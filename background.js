// background.js

let pendingLuChatData = null;
const CHUNK_SIZE = 4 * 1024 * 1024;

chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {

    if (message.type === "SET_LUCHAT_DATA_INIT") {
      pendingLuChatData = {
        prompt: message.prompt,
        files: message.files.map(file => ({
          name: file.name,
          byteLength: file.byteLength,
          bytes: new Uint8Array(file.byteLength)
        }))
      };
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === "SET_LUCHAT_DATA_CHUNK") {
      const file = pendingLuChatData?.files[message.fileIndex];
      if (!file) {
        sendResponse({ ok: false, error: "Missing LU Chat file" });
        return true;
      }
      file.bytes.set(
        new Uint8Array(message.bytes),
        message.offset
      );
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === "GET_LUCHAT_DATA") {
      if (!pendingLuChatData) {
        sendResponse({ ok: true, data: null });
        return true;
      }
      sendResponse({
        ok: true,
        data: {
          prompt: pendingLuChatData.prompt,
          files: pendingLuChatData.files.map(file => ({
            name: file.name,
            byteLength: file.byteLength
          }))
        }
      });
      return true;
    }

    if (message.type === "GET_LUCHAT_DATA_CHUNK") {
      const file = pendingLuChatData?.files[message.fileIndex];
      if (!file) {
        sendResponse({ ok: false, error: "Missing LU Chat file" });
        return true;
      }

      const offset = message.offset;
      const end = Math.min(
        offset + CHUNK_SIZE,
        file.byteLength
      );
      sendResponse({
        ok: true,
        bytes: Array.from(file.bytes.slice(offset, end))
      });
      return true;
    }

    if (message.type === "CLEAR_LUCHAT_DATA") {
      pendingLuChatData = null;
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === "OPEN_LUCHAT") {
      chrome.storage.local.get("settings").then(({ settings }) => {
        if (settings?.luChatWindow !== false) {
          chrome.windows.create({
            url: "https://luchat.universiteitleiden.nl/",
            type: "popup",
            width: 1400,
            height: 1000
          });
        } else {
          chrome.tabs.create({
            url: "https://luchat.universiteitleiden.nl/"
          });
        }
      });
      sendResponse({ ok: true });
      return true;
    }
  }
);
