(() => {
  console.log("LU Chat connected");

  function getTextarea() {
    return document.querySelector('[data-testid="chat-input"]');
  }

  function getFileInput() {
    return document.querySelector('input[type="file"][accept="*"]');
  }

  function insertPrompt(prompt) {
    const textarea = getTextarea();
    if (!textarea) return false;
    textarea.value = prompt || "";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    console.log("Prompt inserted");
    return true;
  }

  async function uploadFiles(storedFiles) {
    const input = getFileInput();
    if (!input) return false;

    const dt = new DataTransfer();
    for (const storedFile of storedFiles) {
      dt.items.add(new File([new Uint8Array(storedFile.bytes)], storedFile.name));
    }

    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    console.log("Files uploaded:", storedFiles.length);
    await chrome.runtime.sendMessage({ type: "CLEAR_LUCHAT_DATA" });
    return true;
  }

  async function waitForUploads(expected) {
    const container = document.querySelector(
      '[data-testid="chat-input-attachments-container"]'
    );

    if (!container) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      return;
    }

    await new Promise((resolve) => {
      let finished = false;

      const check = () => {
        const uploaded =
          container.querySelectorAll('.p-2 > *').length ||
          container.children.length;

        if (uploaded >= expected) {
          if (!finished) {
            finished = true;
            observer.disconnect();
            resolve();
          }
        }
      };

      const observer =
        new MutationObserver(check);

      observer.observe(container, {
        childList: true,
        subtree: true
      });

      check();
      setTimeout(() => {
        if (!finished) {
          finished = true;
          observer.disconnect();
          resolve();
        }
      }, 10000);
    });
  }

  async function run() {
    const response = await chrome.runtime.sendMessage({ type: "GET_LUCHAT_DATA" });
    const data = response?.data;
    if (!data) return;

    const storedFiles = [];
    for (let fileIndex = 0; fileIndex < data.files.length; fileIndex++) {
      const metadata = data.files[fileIndex];
      const bytes = new Uint8Array(metadata.byteLength);
      for (let offset = 0; offset < metadata.byteLength; offset += 4 * 1024 * 1024) {
        const chunk = await chrome.runtime.sendMessage({
          type: "GET_LUCHAT_DATA_CHUNK",
          fileIndex,
          offset
        });
        if (!chunk?.ok) {
          throw new Error(chunk?.error || "Could not read LU Chat file");
        }
        bytes.set(new Uint8Array(chunk.bytes), offset);
      }
      storedFiles.push({
        name: metadata.name,
        bytes: Array.from(bytes)
      });
    }

    data.files = storedFiles;

    const settingsData =
      await chrome.storage.local.get("settings");
    const autoSend =
      settingsData.settings?.autoSend === true;

    let promptDone = false;
    let uploadDone = false;
    let autoSendScheduled = false;
    const timer = setInterval(async () => {
      if (!uploadDone && data.files?.length) {
        await chrome.runtime.sendMessage({
          type: "LU_CHAT_STATUS",
          status: "Bestanden uploaden..."
        });
        uploadDone = await uploadFiles(data.files);
      }

      if (uploadDone && !promptDone) {
        await waitForUploads(data.files.length);
        await chrome.runtime.sendMessage({
          type: "LU_CHAT_STATUS",
          status: "Prompt invullen..."
        });
        promptDone = insertPrompt(data.prompt);
      }

      if (promptDone && uploadDone) {
        clearInterval(timer);
        if (autoSend && !autoSendScheduled) {
          autoSendScheduled = true;
          setTimeout(() => {
            document
              .querySelector('[data-testid="submit-chat"]')
              ?.click();
          }, 1000);
        }
        await chrome.runtime.sendMessage({
          type: "LU_CHAT_STATUS",
          status: autoSend
            ? "Prompt verzonden naar LU Chat"
            : "Klaar voor verzending"
        });
        console.log("LU Chat sync complete");
      }
    }, 500);
  }

  run().catch(console.error);
})();
