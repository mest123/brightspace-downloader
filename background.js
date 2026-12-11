'use strict';

const BRIGHTSPACE_ORIGIN = 'https://brightspace.universiteitleiden.nl';
const LUCHAT_ORIGIN = 'https://luchat.universiteitleiden.nl';
const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_TRANSFER_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 100;
const MAX_PROMPT_LENGTH = 20_000;
const TRANSFER_TTL_MS = 10 * 60 * 1000;

let pendingTransfer = null;

const HANDLED_MESSAGES = new Set([
  'SET_LUCHAT_DATA_INIT',
  'SET_LUCHAT_DATA_CHUNK',
  'GET_LUCHAT_DATA',
  'GET_LUCHAT_DATA_CHUNK',
  'CLEAR_LUCHAT_DATA',
  'CANCEL_LUCHAT_DATA',
  'OPEN_LUCHAT',
  'LU_CHAT_STATUS'
]);

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function senderOrigin(sender) {
  try {
    return new URL(sender.url).origin;
  } catch {
    return null;
  }
}

function requireContentScript(sender, origin) {
  requireCondition(sender.id === chrome.runtime.id, 'Onbekende afzender.');
  requireCondition(Number.isInteger(sender.tab?.id), 'Een content-script is vereist.');
  requireCondition(sender.frameId === 0, 'Alleen het hoofdframe is toegestaan.');
  requireCondition(senderOrigin(sender) === origin, 'Niet-toegestane herkomst.');
  requireCondition(typeof sender.documentId === 'string', 'Documentidentiteit ontbreekt.');
}

function expireTransfer() {
  if (pendingTransfer && Date.now() >= pendingTransfer.expiresAt) {
    disposeTransfer(pendingTransfer);
    pendingTransfer = null;
  }
}

function disposeTransfer(transfer) {
  if (!transfer) return;
  transfer.prompt = '';
  for (const file of transfer.files || []) {
    file.bytes.fill(0);
    file.receivedBytes = 0;
  }
  transfer.files = [];
}

function requireTransfer() {
  expireTransfer();
  requireCondition(pendingTransfer !== null, 'Geen actieve overdracht; start opnieuw.');
  return pendingTransfer;
}

function requireProducer(sender) {
  requireContentScript(sender, BRIGHTSPACE_ORIGIN);
  const transfer = requireTransfer();
  requireCondition(
    sender.tab.id === transfer.sourceTabId &&
      sender.documentId === transfer.sourceDocumentId,
    'Deze overdracht behoort aan een ander Brightspace-document.'
  );
  return transfer;
}

function requireConsumer(sender, transferId) {
  requireContentScript(sender, LUCHAT_ORIGIN);
  const transfer = requireTransfer();
  requireCondition(sender.tab.id === transfer.targetTabId, 'Verkeerd LU Chat-tabblad.');
  requireCondition(transferId === transfer.id, 'Verkeerde overdracht.');
  return transfer;
}

function validateMetadata(message) {
  requireCondition(
    typeof message.prompt === 'string' &&
      message.prompt.trim().length > 0 &&
      message.prompt.length <= MAX_PROMPT_LENGTH,
    'Prompt ontbreekt of is te lang.'
  );
  requireCondition(
    Array.isArray(message.files) &&
      message.files.length > 0 &&
      message.files.length <= MAX_FILES,
    'Ongeldig aantal bestanden.'
  );

  let totalBytes = 0;
  const metadata = message.files.map(file => {
    requireCondition(file && typeof file === 'object', 'Ongeldige bestandsmetadata.');
    requireCondition(
      typeof file.name === 'string' &&
        file.name.length > 0 &&
        file.name.length <= 180 &&
        !/[\\/\x00-\x1f]/.test(file.name) &&
        file.name !== '.' && file.name !== '..',
      'Ongeldige bestandsnaam.'
    );
    requireCondition(
      Number.isSafeInteger(file.byteLength) && file.byteLength >= 0,
      'Ongeldige bestandsgrootte.'
    );
    totalBytes += file.byteLength;
    requireCondition(totalBytes <= MAX_TRANSFER_BYTES, 'LU Chat-limiet van 64 MiB bereikt.');
    return { name: file.name, byteLength: file.byteLength };
  });

  // Pas alloceren nadat alle metadata is gecontroleerd.
  return metadata.map(file => ({
    ...file,
    bytes: new Uint8Array(file.byteLength),
    receivedBytes: 0
  }));
}

function getFile(transfer, index) {
  requireCondition(
    Number.isInteger(index) && index >= 0 && index < transfer.files.length,
    'Ongeldige bestandsindex.'
  );
  return transfer.files[index];
}

function isComplete(transfer) {
  return transfer.files.every(file => file.receivedBytes === file.byteLength);
}

async function openLuChat(sender) {
  const transfer = requireProducer(sender);
  requireCondition(isComplete(transfer), 'Nog niet alle bestandsbytes zijn ontvangen.');
  requireCondition(!transfer.opening && transfer.targetTabId === null, 'LU Chat is al geopend.');
  transfer.opening = true;

  try {
    const { settings } = await chrome.storage.local.get('settings');
    let tabId;

    if (settings?.luChatWindow !== false) {
      const windowInfo = await chrome.windows.create({
        url: LUCHAT_ORIGIN + '/',
        type: 'popup',
        width: 1400,
        height: 1000
      });
      tabId = windowInfo.tabs?.[0]?.id;
      if (!Number.isInteger(tabId)) {
        const tabs = await chrome.tabs.query({ windowId: windowInfo.id });
        tabId = tabs[0]?.id;
      }
    } else {
      const tab = await chrome.tabs.create({ url: LUCHAT_ORIGIN + '/' });
      tabId = tab.id;
    }

    requireCondition(Number.isInteger(tabId), 'LU Chat-tabblad kon niet worden bepaald.');
    requireCondition(pendingTransfer === transfer, 'Overdracht is intussen beëindigd.');
    transfer.targetTabId = tabId;
    return { ok: true };
  } finally {
    transfer.opening = false;
  }
}

async function handleMessage(message, sender) {
  expireTransfer();

  switch (message.type) {
    case 'SET_LUCHAT_DATA_INIT': {
      requireContentScript(sender, BRIGHTSPACE_ORIGIN);
      requireCondition(pendingTransfer === null, 'Er loopt al een LU Chat-overdracht.');
      const files = validateMetadata(message);
      pendingTransfer = {
        id: crypto.randomUUID(),
        prompt: message.prompt,
        files,
        sourceTabId: sender.tab.id,
        sourceDocumentId: sender.documentId,
        targetTabId: null,
        targetDocumentId: null,
        opening: false,
        expiresAt: Date.now() + TRANSFER_TTL_MS
      };
      return { ok: true, transferId: pendingTransfer.id };
    }

    case 'SET_LUCHAT_DATA_CHUNK': {
      const transfer = requireProducer(sender);
      requireCondition(transfer.targetTabId === null && !transfer.opening, 'Overdracht is al afgesloten voor schrijven.');
      const file = getFile(transfer, message.fileIndex);
      requireCondition(
        Number.isSafeInteger(message.offset) && message.offset === file.receivedBytes,
        'Chunk heeft een onjuiste offset of volgorde.'
      );
      requireCondition(
        Array.isArray(message.bytes) && message.bytes.length > 0 &&
          message.bytes.length <= CHUNK_SIZE &&
          message.offset + message.bytes.length <= file.byteLength,
        'Ongeldige chunkgrootte.'
      );
      requireCondition(
        message.bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255),
        'Chunk bevat ongeldige bytes.'
      );
      file.bytes.set(message.bytes, message.offset);
      file.receivedBytes += message.bytes.length;
      return { ok: true };
    }

    case 'OPEN_LUCHAT':
      return openLuChat(sender);

    case 'GET_LUCHAT_DATA': {
      requireContentScript(sender, LUCHAT_ORIGIN);
      if (!pendingTransfer) return { ok: true, data: null };
      const transfer = requireTransfer();
      // Het content-script kan starten voordat tabs.create/windows.create terugkeert.
      if (transfer.targetTabId === null) return { ok: true, data: null };
      requireCondition(sender.tab.id === transfer.targetTabId, 'Verkeerd LU Chat-tabblad.');
      requireCondition(isComplete(transfer), 'Overdracht is onvolledig.');
      if (transfer.targetDocumentId === null) {
        transfer.targetDocumentId = sender.documentId;
      }
      return {
        ok: true,
        data: {
          transferId: transfer.id,
          prompt: transfer.prompt,
          files: transfer.files.map(({ name, byteLength }) => ({ name, byteLength }))
        }
      };
    }

    case 'GET_LUCHAT_DATA_CHUNK': {
      const transfer = requireConsumer(sender, message.transferId);
      const file = getFile(transfer, message.fileIndex);
      requireCondition(
        Number.isSafeInteger(message.offset) && message.offset >= 0 &&
          message.offset < file.byteLength && message.offset % CHUNK_SIZE === 0,
        'Ongeldige leesoffset.'
      );
      const end = Math.min(message.offset + CHUNK_SIZE, file.byteLength);
      return { ok: true, bytes: Array.from(file.bytes.subarray(message.offset, end)) };
    }

    case 'CLEAR_LUCHAT_DATA':
      requireConsumer(sender, message.transferId);
      disposeTransfer(pendingTransfer);
      pendingTransfer = null;
      return { ok: true };

    case 'CANCEL_LUCHAT_DATA':
      requireProducer(sender);
      disposeTransfer(pendingTransfer);
      pendingTransfer = null;
      return { ok: true };

    case 'LU_CHAT_STATUS': {
      const transfer = requireConsumer(sender, message.transferId);
      requireCondition(
        typeof message.status === 'string' && message.status.length <= 500,
        'Ongeldige status.'
      );
      try {
        await chrome.tabs.sendMessage(transfer.sourceTabId, {
          type: 'LU_CHAT_STATUS',
          status: message.status
        }, { documentId: transfer.sourceDocumentId });
      } catch {
        // De bronpagina kan gesloten zijn; dit maakt de bestandsoverdracht niet ongeldig.
      }
      return { ok: true };
    }

    default:
      throw new Error('Onbekend bericht.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object' || !HANDLED_MESSAGES.has(message.type)) {
    return false;
  }

  handleMessage(message, sender)
    .then(sendResponse)
    .catch(error => sendResponse({ ok: false, error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  if (pendingTransfer &&
      (tabId === pendingTransfer.sourceTabId || tabId === pendingTransfer.targetTabId)) {
    disposeTransfer(pendingTransfer);
    pendingTransfer = null;
  }
});