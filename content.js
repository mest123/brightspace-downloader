(()=>{let runtimeAvailable=false;try{runtimeAvailable=typeof chrome.runtime?.id==='string'}catch{}if(window.__bsDownloader223&&runtimeAvailable)return;if(!runtimeAvailable)return;window.__bsDownloader223=true;
const MAX_LUCHAT_BYTES = 64 * 1024 * 1024;
const LUCHAT_CHUNK_SIZE = 4 * 1024 * 1024;

async function sendExtensionMessage(message) {
  let response;
  try {
    response = await chrome.runtime.sendMessage(message);
  } catch (error) {
    if (String(error?.message || error).includes('Extension context invalidated')) {
      throw new Error('De extensie is herladen. Vernieuw deze Brightspace-tab en open de downloader opnieuw.');
    }
    throw error;
  }
  if (!response?.ok) {
    throw new Error(response?.error || 'Geen geldig antwoord van de extensie.');
  }
  return response;
}

async function readBoundedFile(url, maximumBytes) {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) {
    throw new Error('Ongeldig downloadbudget.');
  }
  const target = new URL(url, location.origin);
  if (target.origin !== location.origin || target.protocol !== 'https:') {
    throw new Error('Bestanden moeten van dezelfde HTTPS-herkomst komen.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(target.href, {
      credentials: 'same-origin',
      redirect: 'error',
      signal: controller.signal
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) > maximumBytes) {
      throw new Error('Downloadlimiet bereikt.');
    }
    if (!response.body) throw new Error('Geen leesbare downloadstream.');

    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maximumBytes) {
          await reader.cancel();
          throw new Error('Downloadlimiet bereikt.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return new Blob(chunks);
  } finally {
    clearTimeout(timer);
  }
}
const defaults={theme:'auto',accent:'blue',compact:false,language:'nl',autoSend:false,luChatWindow:true,prompts:[{id:'summary',name:'Samenvatting',prompt:'Maak een uitgebreide samenvatting van de geüploade documenten.',description:'Algemene analyse'},{id:'flashcards',name:'Flashcards',description:'Vraag-antwoord formaat',prompt:'Maak flashcards in vraag-en-antwoordvorm.'},{id:'exam',name:'Tentamenvragen',description:'Examengericht',prompt:'Maak tentamenvragen met antwoorden.'}]},themes={blue:{a:'#2457c5',b:'#3364cf',s:'#eaf0ff',r:['#5f8fff','#7ca7ff','#99c0ff','#b2d4ff']},green:{a:'#43835a',b:'#4b9565',s:'#ebf8ef',r:['#61a677','#7fba8f','#a4d1ad','#c8e5ca']},purple:{a:'#8051a8',b:'#8e63b8',s:'#f4effb',r:['#9a70bd','#b18dce','#c8addb','#dfd0ec']},pink:{a:'#c54879',b:'#d65a8e',s:'#fff0f6',r:['#dc76a0','#e592b3','#efb0c7','#f7d0df']},cyan:{a:'#087e8b',b:'#1195a2',s:'#e8f7f8',r:['#43a6ad','#69bbc0','#92d1d3','#bee6e6']},coral:{a:'#c75d42',b:'#d46e52',s:'#fff1ec',r:['#da826b','#e49d8a','#edb9aa','#f6d7ce']}},media=matchMedia('(prefers-color-scheme: dark)'),words={nl:{title:'Brightspace Downloader',sub:'Download cursusbestanden',name:'Naam',hint:'Wordt gebruikt als naam van de ZIP',search:'Zoek bestand…',all:'Alles',none:'Wissen',selected:'geselecteerd',zip:'Download ZIP',loading:'Cursusinhoud laden…',fetch:'Bestanden ophalen',build:'ZIP samenstellen…',save:'ZIP opslaan…',done:'ZIP opgeslagen',missing:'Vaknaam niet gevonden; vul hem in.',source:'Naam uit de Brightspace-pagina.',empty:'Geen downloadbare bestanden.',failed:'Download mislukt',limit:'Limiet van 512 MiB bereikt.',folder:'Map'},en:{title:'Brightspace Downloader',sub:'Download course files',name:'Name',hint:'Used as the ZIP filename',search:'Search files…',all:'All',none:'Clear',selected:'selected',zip:'Download ZIP',loading:'Loading course content…',fetch:'Retrieving files',build:'Building ZIP…',save:'Saving ZIP…',done:'ZIP saved',missing:'Course name not found; enter it.',source:'Name from the Brightspace page.',empty:'No downloadable files.',failed:'Download failed',limit:'512 MiB limit reached.',folder:'Folder'}};const luStatus={nl:{preparing:'Bestanden voorbereiden...',opening:'LU Chat openen...',uploading:'Bestanden uploaden...',prompting:'Prompt invullen...',ready:'LU Chat is klaar.'}};
let active=null;const pause=ms=>new Promise(r=>setTimeout(r,ms));
function normalizePrompts(value, fallback) {
  const candidates = Array.isArray(value) ? value : fallback;
  const seen = new Set();
  return candidates.slice(0, 100).flatMap(item => {
    if (!item || typeof item !== 'object' ||
        typeof item.name !== 'string' || typeof item.prompt !== 'string') return [];
    const name = item.name.trim().slice(0, 140);
    const prompt = item.prompt.trim().slice(0, 20_000);
    if (!name || !prompt) return [];
    let id = typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 100
      ? item.id : crypto.randomUUID();
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    return [{
      id,
      name,
      description: typeof item.description === 'string' ? item.description.slice(0, 300) : '',
      prompt
    }];
  });
}
function prefs(x){return{theme:['auto','light','dark'].includes(x.theme)?x.theme:'auto',accent:Object.hasOwn(themes,x.accent)?x.accent:'blue',compact:Boolean(x.compact),language:x.language==='en'?'en':'nl',autoSend:Boolean(x.autoSend),luChatWindow:x.luChatWindow!==false,prompts:normalizePrompts(x.prompts,defaults.prompts)}}function safe(x,f=''){let s=String(x||'').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'');if(!s)s=f;if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))s='_'+s;return s.slice(0,140)}
function normalizeCourseName(name){if(!name)return'';const parts=String(name).replace(/\s+/g,' ').trim().split(/\s+-\s+/).map(x=>x.trim()).filter(Boolean);let c=parts[parts.length-1]||name;c=c.replace(/^\d{4,6}-[A-Z0-9]{1,5}\s+/i,'').replace(/\s+(?:en|&)\s+Incident\s*respons(?:e)?$/i,'').replace(/\s+and\s+Incident\s+Response$/i,'').trim();return c}function candidate(x){const c=normalizeCourseName(String(x||'').replace(/\s+/g,' ').trim().replace(/^(?:Homepage|Home\s*page|Startpagina|Start\s*page)\s*[-–—:]\s*/i,''));return c.length>3&&!/^(Brightspace|Homepage|Startpagina|Content|Inhoud|Assignments|Opdrachten|Grades|Calendar)$/i.test(c)?c:''}function roots(){const a=[document],seen=new Set();for(let i=0;i<a.length;i++){const r=a[i];if(seen.has(r))continue;seen.add(r);for(const el of r.querySelectorAll('*'))if(el.shadowRoot)a.push(el.shadowRoot)}return a}function nameFromPage(){for(const r of roots())for(const sel of['.d2l-navigation-s-course-name','[data-ouname]','.vui-breadcrumb-last','.d2l-course-title','.d2l-page-header h1'])for(const el of r.querySelectorAll(sel)){const n=candidate(el.getAttribute?.('data-ouname')||el.textContent||el.getAttribute?.('title'));if(n)return n}const title=candidate(document.querySelector('title')?.textContent||document.title);if(title)return title;for(const r of roots())for(const h of r.querySelectorAll('h1')){const n=candidate(h.textContent);if(n)return n}return''}
function courseId(){const u=new URL(location.href),p=[/\/d2l\/le\/lessons\/(\d+)(?:\/|$)/i,/\/d2l\/le\/content\/(\d+)(?:\/|$)/i,/\/d2l\/home\/(\d+)(?:\/|$)/i,/\/content\/enforced\/(\d+)(?:-|\/)/i],id=p.map(x=>u.pathname.match(x)?.[1]).find(Boolean);if(id)return id;for(const k of['ou','orgUnitId','orgUnitID'])if(/^\d+$/.test(u.searchParams.get(k)||''))return u.searchParams.get(k);return null}async function json(path){const r=await fetch(location.origin+path,{credentials:'include'});if(!r.ok)throw Error('HTTP '+r.status);if(!(r.headers.get('content-type')||'').includes('json'))throw Error('Ongeldige JSON');return r.json()}function fname(t){let x='';try{x=decodeURIComponent(new URL(t.Url,location.origin).pathname.split('/').pop()||'')}catch{}return safe(x||t.Title,'bestand-'+(t.TopicId||t.Identifier))}function totalFiles(m){let n=(m.Topics||[]).filter(t=>String(t.TypeIdentifier||'').toLowerCase()==='file'&&!t.IsBroken).length;for(const c of m.Modules||[])n+=totalFiles(c);return n}
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});async function crc(b){let c=0xffffffff;for(let i=0;i<b.length;i+=131072){c=b.subarray(i,i+131072).reduce((a,x)=>crcTable[(a^x)&255]^(a>>>8),c);if(i%2097152===0)await pause(0)}return(c^0xffffffff)>>>0}async function makeZip(items,onProgress){if(items.length>65535){throw new Error('Te veel bestanden voor deze ZIP-generator.')}for(const item of items){const segments=item.path.split('/');if(segments.some(segment=>!segment||segment==='.'||segment==='..')||item.path.includes('\\')||new TextEncoder().encode(item.path).length>65535){throw new Error('Ongeldig of te lang ZIP-pad.')}}const enc=new TextEncoder(),local=[],central=[];let off=0,size=0;for(let i=0;i<items.length;i++){onProgress(i,items.length);const e=items[i],n=enc.encode(e.path),b=e.bytes,c=await crc(b),l=new Uint8Array(30+n.length),lv=new DataView(l.buffer);lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint32(14,c,true);lv.setUint32(18,b.length,true);lv.setUint32(22,b.length,true);lv.setUint16(26,n.length,true);l.set(n,30);const q=new Uint8Array(46+n.length),v=new DataView(q.buffer);v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x0800,true);v.setUint32(16,c,true);v.setUint32(20,b.length,true);v.setUint32(24,b.length,true);v.setUint16(28,n.length,true);v.setUint32(42,off,true);q.set(n,46);local.push(l,b);central.push(q);off+=l.length+b.length;size+=q.length}const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,items.length,true);v.setUint16(10,items.length,true);v.setUint32(12,size,true);v.setUint32(16,off,true);return new Blob([...local,...central,end],{type:'application/zip'})}
async function show(id){if(active?.busy)return;active?.host?.remove();const saved=await chrome.storage.local.get('settings'),s=prefs({...defaults,...saved.settings}),w=words[s.language],host=document.createElement('div');document.documentElement.append(host);const root=host.attachShadow({mode:'open'}),sharedLink=document.createElement('link'),style=document.createElement('style');sharedLink.rel='stylesheet';sharedLink.href=chrome.runtime.getURL('shared.css');root.append(sharedLink,style);const pane=document.createElement('section');pane.className='panel';pane.innerHTML=`
  <header>
    <div class="brand">
      <span class="logo">B</span>
      <div class="heading">
        <b>${w.title}</b>
        <small>${w.sub}</small>
      </div>
    </div>
    <button class="close" type="button" aria-label="Sluiten">×</button>
  </header>

  <div class="course-heading">
    <input class="name" id="course-name" type="text" aria-label="${w.name}">
  </div>

  <section class="tools">
    <div class="searchbox">
      <input class="search" type="search" placeholder="${w.search}">
    </div>
    <div class="actions">
      <button class="all" type="button">${w.all}</button>
      <button class="none" type="button">${w.none}</button>
    </div>
  </section>

  <main class="tree">${w.loading}</main>

  <footer>
    <div class="selection-summary">0 bestanden geselecteerd</div>
    <div class="status-row">
      <span class="status-dot" aria-hidden="true"></span>
      <span class="status-label">LU Chat nog niet geopend</span>
    </div>
    <div class="lu-actions">
      <button class="lu-toggle" type="button">
        <svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18v-3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-5l-5 4a1 1 0 0 1-2-1Z"/></svg>
        <span>Ask LU Chat</span>
      </button>
    </div>
    <button class="download" type="button" disabled>
      <svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 5-5m-5 5-5-5M5 21h14"/></svg>
      <span>${w.zip}</span>
    </button>
    <div class="progress" hidden>
      <div class="fill"></div>
    </div>
    <div class="status"></div>
  </footer>
`;root.append(pane);const $=q=>root.querySelector(q),tree=$('.tree'),status=$('.status'),input=$('.name'),search=$('.search'),button=$('.download'),progress=$('.progress'),fill=$('.fill'),files=[],modules=[];let api='',busy=false;const state={host,busy:false,apply:x=>{Object.assign(s,prefs(x));stylePanel()}};active=state;
function stylePanel(){
  const dark=s.theme=="dark"||(s.theme=="auto"&&media.matches);
  const t=themes[s.accent];
  host.dataset.theme=dark?"dark":"light";
  pane.classList.toggle("compact",s.compact);
  pane.style.setProperty("--accent",t.a);
  pane.style.setProperty("--strong",t.b);
  pane.style.setProperty("--accent-soft",t.s);
  pane.style.setProperty("--canvas",dark?"#151b26":"#f5f7fb");
  pane.style.setProperty("--card",dark?"#1d2634":"#ffffff");
  pane.style.setProperty("--soft",dark?"#263243":"#f1f4f9");
  pane.style.setProperty("--fg",dark?"#edf2fa":"#172033");
  pane.style.setProperty("--muted",dark?"#a0aec2":"#78849a");
  pane.style.setProperty("--line",dark?"#354256":"#e3e8f0");
}

stylePanel();
async function sendToLuChat(prompt) {
  if (busy) return;
  const chosen = files.filter(file => file.box.checked);
  if (!chosen.length || !api || typeof prompt !== 'string' || !prompt.trim()) return;
  if (chosen.length > 100 || prompt.length > 20_000) {
    status.textContent = 'Maximaal 100 bestanden en 20.000 prompttekens toegestaan.';
    return;
  }

  busy = state.busy = true;
  refresh();
  const preparedFiles = [];
  const errors = [];
  let totalBytes = 0;
  let transferStarted = false;

  try {
    for (let index = 0; index < chosen.length; index++) {
      const file = chosen[index];
      setProgress(index, chosen.length, 'Bestanden voorbereiden: ' + file.title);
      try {
        const url = '/d2l/api/le/' + encodeURIComponent(api) + '/' + id +
          '/content/topics/' + encodeURIComponent(file.id) + '/file';
        const blob = await readBoundedFile(url, MAX_LUCHAT_BYTES - totalBytes);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        preparedFiles.push({ name: file.name, bytes });
        totalBytes += bytes.byteLength;
      } catch (error) {
        errors.push(file.title + ': ' + error.message);
      }
    }

    if (!preparedFiles.length) throw new Error(errors.join('\n') || w.empty);
    if (errors.length) throw new Error('Niet alle bestanden konden worden voorbereid:\n' + errors.join('\n'));

    const initMessage = {
      type: 'SET_LUCHAT_DATA_INIT',
      prompt,
      files: preparedFiles.map(file => ({ name: file.name, byteLength: file.bytes.byteLength }))
    };
    await sendExtensionMessage(initMessage);
    transferStarted = true;

    for (let fileIndex = 0; fileIndex < preparedFiles.length; fileIndex++) {
      const bytes = preparedFiles[fileIndex].bytes;
      for (let offset = 0; offset < bytes.length; offset += LUCHAT_CHUNK_SIZE) {
        await sendExtensionMessage({
          type: 'SET_LUCHAT_DATA_CHUNK',
          fileIndex,
          offset,
          bytes: Array.from(bytes.subarray(offset, offset + LUCHAT_CHUNK_SIZE))
        });
      }
    }

    await sendExtensionMessage({ type: 'OPEN_LUCHAT' });
    setProgress(1, 1, 'LU Chat geopend; bestanden worden aan de pagina aangeboden.');
  } catch (error) {
    if (transferStarted) {
      try {
        await sendExtensionMessage({ type: 'CANCEL_LUCHAT_DATA' });
      } catch {
        // Overdracht kan al zijn beëindigd.
      }
    }
    status.textContent = w.failed + ': ' + error.message;
  } finally {
    for (const file of preparedFiles) file.bytes.fill(0);
    preparedFiles.length = 0;
    busy = state.busy = false;
    refresh();
  }
}
const luToggle=root.querySelector('.lu-toggle');
const luActions=root.querySelector('.lu-actions');
const popover=document.createElement('section');
popover.className='lu-popover';
popover.hidden=true;
const title=document.createElement('h2');
title.textContent='Ask LU Chat';
popover.append(title);
for(const preset of s.prompts){
 const card=document.createElement('button');
 card.type='button';
 card.className='lu-option';
 const presetName = document.createElement('b');
 presetName.textContent = String(preset.name || '');
 const presetDescription = document.createElement('small');
 presetDescription.textContent = String(preset.description || '');
 card.append(presetName, presetDescription);
 card.onclick=()=>{popover.hidden=true;sendToLuChat(preset.prompt)};
 popover.append(card);
}
const divider=document.createElement('div');
divider.className='lu-divider';
popover.append(divider);
const own=document.createElement('button');
own.type='button';
own.className='lu-option lu-new';
own.innerHTML='<b>Eigen prompt</b><small>Nieuw prompt toevoegen</small>';
own.onclick=()=>{popover.hidden=true;const name=window.prompt('Naam:','Eigen prompt');if(!name)return;const prompt=window.prompt('Prompt:');if(!prompt)return;const next=[...s.prompts,{id:crypto.randomUUID(),name:name.slice(0,140),description:'Eigen prompt',prompt:prompt.slice(0,20_000)}];s.prompts=next;chrome.storage.local.set({settings:{...s,prompts:next}}).catch(error=>{status.textContent=error.message})};
popover.append(own);
luActions.append(popover);
luToggle.onclick=()=>{
 popover.hidden=!popover.hidden;
};function refresh(){const n=files.filter(f=>f.box.checked).length;if($('.count'))$('.count').textContent=n+' '+w.selected;const summary=root.querySelector('.selection-summary');if(summary)summary.textContent=n+' '+(n===1?'bestand geselecteerd':'bestanden geselecteerd');button.disabled=busy||!api||!n||!input.value.trim();for(const m of modules){const n=m.boxes.filter(b=>b.checked).length;m.box.checked=m.boxes.length>0&&n===m.boxes.length;m.box.indeterminate=n>0&&n<m.boxes.length}}input.oninput=refresh;$('.close').onclick=()=>{if(!busy){host.remove();if(active===state)active=null}};
function draw(node,parent,folders){for(const t of node.Topics||[]){const tid=t.TopicId||t.Identifier;if(String(t.TypeIdentifier||'').toLowerCase()!=='file'||!t.Url||t.IsBroken||!tid)continue;const row=document.createElement('label'),box=document.createElement('input'),text=document.createElement('span');row.className='file';box.type='checkbox';box.dataset.file='yes';text.textContent=t.Title||fname(t);row.append(box,text);parent.append(row);files.push({id:String(tid),name:fname(t),title:t.Title||fname(t),folders:[...folders],box,row});box.onchange=refresh}for(const m of node.Modules||[]){const branch=document.createElement('section'),row=document.createElement('label'),box=document.createElement('input'),icon=document.createElement('span'),title=document.createElement('span'),badge=document.createElement('span'),children=document.createElement('div');branch.className='branch';row.className='folder';children.className='children';box.type='checkbox';icon.textContent='📁';title.textContent=m.Title||w.folder;badge.className='badge';badge.textContent=totalFiles(m);row.append(box,icon,title,badge);branch.append(row,children);parent.append(branch);draw(m,children,[...folders,safe(m.Title)||w.folder]);const boxes=[...children.querySelectorAll('[data-file]')];modules.push({box,boxes});box.onchange=()=>{boxes.forEach(b=>b.checked=box.checked);refresh()}}}
$('.all').onclick=()=>{files.forEach(f=>f.box.checked=true);refresh()};$('.none').onclick=()=>{files.forEach(f=>f.box.checked=false);refresh()};search.oninput=()=>{const q=search.value.toLocaleLowerCase();for(const f of files)f.row.hidden=q&&!f.title.toLocaleLowerCase().includes(q);for(const b of root.querySelectorAll('.branch'))b.hidden=q&&![...b.querySelectorAll('.file')].some(r=>!r.hidden)};function setProgress(n,total,msg){progress.hidden=false;fill.style.width=Math.min(100,total?n/total*100:0)+'%';if(status)status.textContent=msg}
button.onclick=async()=>{const chosen=files.filter(f=>f.box.checked),base=safe(input.value);if(!chosen.length||!base)return;let handle=null;if(typeof window.showSaveFilePicker==='function'){try{handle=await window.showSaveFilePicker({suggestedName:base+'.zip',types:[{description:'ZIP',accept:{'application/zip':['.zip']}}]})}catch(e){if(e.name==='AbortError')return;if(status)status.textContent=e.message;return}}busy=state.busy=true;refresh();let bytes=0,done=0;const entries=[],used=new Set(),errors=[];try{for(let i=0;i<chosen.length;i++){const f=chosen[i];setProgress(i,chosen.length,w.fetch+' '+(i+1)+'/'+chosen.length+': '+f.title);try{const fileUrl='/d2l/api/le/'+encodeURIComponent(api)+'/'+id+'/content/topics/'+encodeURIComponent(f.id)+'/file';const b=await readBoundedFile(fileUrl,512*1024*1024-bytes);if(bytes+b.size>512*1024*1024)throw Error(w.limit);const m=f.name.match(/^(.*?)(\.[^.]+)?$/),stem=m?.[1]||f.name,ext=m?.[2]||'';let path='',j=0;do{path=[...f.folders,j?safe(stem+' ('+j+')'+ext):f.name].join('/');j++}while(used.has(path.toLowerCase()));used.add(path.toLowerCase());const blobBytes=new Uint8Array(await b.arrayBuffer());entries.push({path,bytes:blobBytes});bytes+=b.size;done++}catch(e){errors.push(f.title+': '+e.message)}await pause(70)}if(!entries.length)throw Error(errors.join('\n')||w.empty);const archive=await makeZip(entries,(n,total)=>setProgress(n,total,w.build));setProgress(1,1,w.save);if(handle){const out=await handle.createWritable();await out.write(archive);await out.close()}else{const url=URL.createObjectURL(archive),a=document.createElement('a');a.href=url;a.download=base+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)}setProgress(1,1,w.done+': '+base+'.zip · '+done+'/'+chosen.length+(errors.length?'\n'+errors.join('\n'):''))}catch(e){if(status)status.textContent=w.failed+': '+e.message}finally{busy=state.busy=false;refresh()}};
try{const versions=await json('/d2l/api/versions/'),le=String(versions.find(v=>v.ProductCode==='le')?.LatestVersion||'');if(!le)throw Error('LE API version missing');api=le;const toc=await json('/d2l/api/le/'+le+'/'+id+'/content/toc');tree.textContent='';draw(toc,tree,[]);if(!files.length)tree.textContent=w.empty;const course=nameFromPage();if(course){input.value=course;const heading=root.querySelector('.course-name');if(heading)heading.textContent=course}else{input.value='';const heading=root.querySelector('.course-name');if(heading)heading.textContent=w.missing}refresh()}catch(e){tree.textContent=w.empty;if(status)status.textContent=w.failed+': '+e.message;refresh()}}
chrome.storage.onChanged.addListener((c,area)=>{if(area==='local'&&c.settings&&active)active.apply({...defaults,...c.settings.newValue})});media.addEventListener('change',()=>{if(active)chrome.storage.local.get('settings').then(x=>active?.apply({...defaults,...x.settings}))});chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id !== chrome.runtime.id) return false;

  if (message?.type === 'LU_CHAT_STATUS') {
    if (sender.tab || typeof message.status !== 'string' || message.status.length > 500) {
      reply({ok:false,error:'Ongeldige statusafzender of status.'});
      return false;
    }
    const label=active?.host?.shadowRoot?.querySelector('.status-label');
    if(label) label.textContent=message.status;
    reply({ok:true});
    return false;
  }

  if (message?.type !== 'OPEN_BRIGHTSPACE_DOWNLOADER') return false;
  if (sender.tab) {
    reply({ok:false,error:'Open de downloader via de extensiepopup.'});
    return false;
  }
  const id=courseId();
  if (!id) {
    reply({ok:false,error:'Open een Brightspace-vak.'});
    return false;
  }
  show(id).then(()=>reply({ok:true})).catch(error=>reply({ok:false,error:error.message}));
  return true;
})})();
