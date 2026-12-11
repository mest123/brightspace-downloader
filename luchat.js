(() => {
  'use strict';

  if (window.__bsLuChatSyncV2) return;
  window.__bsLuChatSyncV2 = true;

  const CHUNK_SIZE = 4 * 1024 * 1024;
  const MAX_TRANSFER_BYTES = 64 * 1024 * 1024;
  const UI_TIMEOUT_MS = 30_000;
  const SELECTORS = {
    prompt: '[data-testid="chat-input"], textarea, [contenteditable="true"], [role="textbox"]',
    files: 'input[type="file"][accept="*"], input[type="file"][multiple]'
  };

  const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  async function send(message) {
    let response;
    try {
      response = await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (String(error?.message || error).includes('Extension context invalidated')) {
        throw new Error('De extensie is herladen. Vernieuw deze tab en open LU Chat opnieuw vanuit Brightspace.');
      }
      throw error;
    }
    if (!response?.ok) throw new Error(response?.error || 'Geen geldig antwoord van de extensie.');
    return response;
  }

  async function waitForValue(getValue, timeoutMs, errorMessage) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await getValue();
      if (value) return value;
      await pause(300);
    }
    throw new Error(errorMessage);
  }

  function validateData(data) {
    if (typeof data.transferId !== 'string' || typeof data.prompt !== 'string' ||
        data.prompt.length === 0 || data.prompt.length > 20_000 ||
        !Array.isArray(data.files) || data.files.length === 0 || data.files.length > 100) {
      throw new Error('Ongeldige overdrachtsmetadata.');
    }

    let total = 0;
    for (const file of data.files) {
      if (!file || typeof file.name !== 'string' ||
          !Number.isSafeInteger(file.byteLength) || file.byteLength < 0) {
        throw new Error('Ongeldige bestandsmetadata.');
      }
      total += file.byteLength;
      if (total > MAX_TRANSFER_BYTES) throw new Error('LU Chat-limiet van 64 MiB bereikt.');
    }
  }

  async function readFiles(data) {
    const files = [];
    for (let fileIndex = 0; fileIndex < data.files.length; fileIndex++) {
      const metadata = data.files[fileIndex];
      const bytes = new Uint8Array(metadata.byteLength);

      for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
        const response = await send({
          type: 'GET_LUCHAT_DATA_CHUNK',
          transferId: data.transferId,
          fileIndex,
          offset
        });
        const expectedLength = Math.min(CHUNK_SIZE, bytes.length - offset);
        if (!Array.isArray(response.bytes) || response.bytes.length !== expectedLength ||
            !response.bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
          throw new Error('Onvolledige of ongeldige bestandschunk.');
        }
        bytes.set(response.bytes, offset);
      }

      // Geen omzetting van een volledig bestand naar een grote gewone JS-array.
      files.push(new File([bytes], metadata.name));
    }
    return files;
  }

  function setPrompt(element, prompt) {
    if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
      element.focus();
      if (typeof element.select === 'function') element.select();
      element.textContent = '';
      document.execCommand?.('insertText', false, prompt);
      if (!promptValue(element).includes(prompt)) element.textContent = prompt;
      element.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, composed: true, inputType: 'insertText', data: prompt }));
      element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: prompt }));
      return;
    }

    const prototype = element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : null;
    if (!prototype) throw new Error('LU Chat-invoerveld is gewijzigd.');
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (!setter) throw new Error('Prompt kon niet worden ingevuld.');
    element.focus();
    setter.call(element, prompt);
    element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: prompt }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function roots() {
    const found = [document];
    const seen = new Set();
    for (let index = 0; index < found.length; index++) {
      const root = found[index];
      if (seen.has(root)) continue;
      seen.add(root);
      for (const element of root.querySelectorAll('*')) {
        if (element.shadowRoot) found.push(element.shadowRoot);
      }
    }
    return found;
  }

  function findElement(selector) {
    for (const root of roots()) {
      for (const element of root.querySelectorAll(selector)) {
        if (!element.disabled) {
          if (element.type === 'file' || (element.isConnected && element.getClientRects().length > 0)) return element;
        }
      }
    }
    return null;
  }

  function promptValue(element) {
    if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
      return String(element.textContent || '');
    }
    return String(element.value || '');
  }

  function setFiles(element, files) {
    const selection = new DataTransfer();
    files.forEach(file => selection.items.add(file));
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
    if (descriptor?.set) descriptor.set.call(element, selection.files);
    else element.files = selection.files;
    element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function run() {
    // Kort opnieuw proberen: het tabblad kan eerder laden dan de worker het koppelt.
    const data = await waitForValue(async () => {
      const response = await send({ type: 'GET_LUCHAT_DATA' });
      return response.data;
    }, 5000, 'Geen overdracht beschikbaar; start opnieuw vanuit Brightspace.');
    validateData(data);

    try {
      const ui = await waitForValue(() => {
        const prompt = findElement(SELECTORS.prompt);
        const input = findElement(SELECTORS.files);
        return prompt && input && !input.disabled ? { prompt, input } : null;
      }, UI_TIMEOUT_MS, 'LU Chat-interface niet beschikbaar; controleer of je bent ingelogd.');

      await send({
        type: 'LU_CHAT_STATUS',
        transferId: data.transferId,
        status: 'Bestanden voorbereiden voor LU Chat…'
      });
      const files = await readFiles(data);
      if (!ui.prompt.isConnected || !ui.input.isConnected || ui.input.disabled) {
        throw new Error('LU Chat-interface of invoer is intussen gewijzigd.');
      }

      setPrompt(ui.prompt, data.prompt);
      setFiles(ui.input, files);
      await pause(300);
      if (!promptValue(ui.prompt).includes(data.prompt)) {
        throw new Error('LU Chat heeft de prompt niet overgenomen.');
      }

      await send({
        type: 'LU_CHAT_STATUS',
        transferId: data.transferId,
        status: 'Alle bestanden en prompt aangeboden. Controleer bijlagen en verzend zelf in LU Chat.'
      });
      await send({ type: 'CLEAR_LUCHAT_DATA', transferId: data.transferId });
    } catch (error) {
      try {
        await send({
          type: 'LU_CHAT_STATUS',
          transferId: data.transferId,
          status: ('LU Chat: ' + error.message).slice(0, 500)
        });
        await send({ type: 'CLEAR_LUCHAT_DATA', transferId: data.transferId });
      } catch {
        // De worker of overdracht kan inmiddels verdwenen zijn.
      }
      throw error;
    }
  }

  run().catch(error => console.error('[Brightspace Downloader]', error.message));
})();