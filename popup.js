const defaults={
  theme:'auto',
  accent:'blue',
  compact:false,
  language:'nl',
  autoSend:false,
  luChatWindow:true,
  prompts:[
    {id:'summary',name:'Samenvatting',description:'Algemene analyse',prompt:'Maak een uitgebreide samenvatting van de geüploade documenten.'},
    {id:'flashcards',name:'Flashcards',description:'Vraag-antwoord formaat',prompt:'Maak flashcards in vraag-en-antwoordvorm.'},
    {id:'exam',name:'Tentamenvragen',description:'Examengericht',prompt:'Maak tentamenvragen met antwoorden.'}
  ]
};

const GITHUB_OWNER = 'mest123';
const GITHUB_REPO = 'brightspace-downloader';
const CURRENT_VERSION = chrome.runtime.getManifest().version;

const themes={
  blue:{a:'#2457c5',b:'#3364cf',s:'#eaf0ff',r:['#5f8fff','#7ca7ff','#99c0ff','#b2d4ff'],nl:'Blauw',en:'Blue'},
  green:{a:'#43835a',b:'#4b9565',s:'#ebf8ef',r:['#61a677','#7fba8f','#a4d1ad','#c8e5ca'],nl:'Groen',en:'Green'},
  purple:{a:'#8051a8',b:'#8e63b8',s:'#f4effb',r:['#9a70bd','#b18dce','#c8addb','#dfd0ec'],nl:'Paars',en:'Purple'},
  pink:{a:'#c54879',b:'#d65a8e',s:'#fff0f6',r:['#dc76a0','#e592b3','#efb0c7','#f7d0df'],nl:'Roze',en:'Pink'},
  cyan:{a:'#087e8b',b:'#1195a2',s:'#e8f7f8',r:['#43a6ad','#69bbc0','#92d1d3','#bee6e6'],nl:'Turkoois',en:'Teal'},
  coral:{a:'#c75d42',b:'#d46e52',s:'#fff1ec',r:['#da826b','#e49d8a','#edb9aa','#f6d7ce'],nl:'Koraal',en:'Coral'}
};

const text={
  nl:{
    tag:'Download cursusbestanden',open:'Open downloader',unsupported:'Open eerst Leiden Brightspace in deze tab.',
    inject:'De downloader kon niet in deze pagina worden geladen: ',theme:'Thema',compact:'Compacte weergave',
    help:'Smaller paneel, minder tussenruimte en geen zoekveld.',language:'Taal',
    appearance:'Uiterlijk',luchat:'LU Chat',advanced:'Geavanceerd',colors:'Kleuren',
    autoSend:'Auto-send',window:'Apart venster',prompts:'Prompts',newPrompt:'+ Nieuwe prompt',
    newPromptTitle:'Nieuwe prompt',editPromptTitle:'Prompt bewerken',name:'Naam',description:'Beschrijving',
    promptText:'Prompt',cancel:'Annuleren',save:'Opslaan',advancedText:'Extra instellingen worden hier later geplaatst.'
  },
  en:{
    tag:'Download course files',open:'Open downloader',unsupported:'Open Leiden Brightspace in this tab first.',
    inject:'Could not load the downloader into this page: ',theme:'Theme',compact:'Compact view',
    help:'Narrower panel, less spacing and no search field.',language:'Language',
    appearance:'Appearance',luchat:'LU Chat',advanced:'Advanced',colors:'Colors',
    autoSend:'Auto-send',window:'Separate window',prompts:'Prompts',newPrompt:'+ New prompt',
    newPromptTitle:'New prompt',editPromptTitle:'Edit prompt',name:'Name',description:'Description',
    promptText:'Prompt',cancel:'Cancel',save:'Save',advancedText:'Additional settings will be placed here later.'
  }
};

const $=id=>document.getElementById(id);
const status=$('status');
const panel=$('settings');
const button=$('open');
const media=matchMedia('(prefers-color-scheme:dark)');
let s={...defaults};
let editingPromptId=null;
let draggedPromptId=null;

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

function normalize(x){
  return {
    theme:['auto','light','dark'].includes(x.theme)?x.theme:'auto',
    accent:Object.hasOwn(themes, x.accent)?x.accent:'blue',
    compact:Boolean(x.compact),
    language:x.language==='en'?'en':'nl',
    autoSend:Boolean(x.autoSend),
    luChatWindow:x.luChatWindow!==false,
    prompts:normalizePrompts(x.prompts, defaults.prompts)
  };
}

function paintPalette(){
  const box=$('palette');
  if(!box)return;
  box.textContent='';
  for(const [key,t] of Object.entries(themes)){
    const item=document.createElement('button');
    item.type='button';
    item.className='swatch';
    item.style.background=t.a;
    item.title=t[s.language];
    item.setAttribute('aria-label',t[s.language]);
    item.setAttribute('aria-pressed',String(s.accent===key));
    item.onclick=async()=>{s.accent=key;await save()};
    box.append(item);
  }
}

function closePromptMenus(except=null){
  for(const menu of document.querySelectorAll('.prompt-menu')){
    if(menu!==except)menu.hidden=true;
  }
}

function movePrompt(id,offset){
  const index=s.prompts.findIndex(prompt=>prompt.id===id);
  const target=index+offset;
  if(index<0||target<0||target>=s.prompts.length)return;
  const [prompt]=s.prompts.splice(index,1);
  s.prompts.splice(target,0,prompt);
  save().catch(error=>{status.textContent=error.message});
}

function removePrompt(id){
  s.prompts=s.prompts.filter(prompt=>prompt.id!==id);
  save().catch(error=>{status.textContent=error.message});
}

function openPromptModal(prompt=null){
  editingPromptId=prompt?.id||null;
  const w=text[s.language];
  $('promptModalTitle').textContent=prompt?w.editPromptTitle:w.newPromptTitle;
  $('promptName').value=prompt?.name||'';
  $('promptDescription').value=prompt?.description||'';
  $('promptText').value=prompt?.prompt||'';
  $('promptModal').hidden=false;
  $('promptName').focus();
}

function closePromptModal(){
  $('promptModal').hidden=true;
  editingPromptId=null;
}

function paintPrompts(){
  const box=$('promptCards');
  if(!box)return;
  box.textContent='';

  s.prompts.forEach((prompt,index)=>{
    const shell=document.createElement('div');
    shell.className='prompt-card-shell';
    const card=document.createElement('article');
    card.className='prompt-card';
    card.draggable=true;
    card.dataset.id=prompt.id;

    card.ondragstart=()=>{
      draggedPromptId=prompt.id;
      card.classList.add('dragging');
    };
    card.ondragend=()=>{
      draggedPromptId=null;
      card.classList.remove('dragging');
    };
    card.ondragover=e=>e.preventDefault();
    card.ondrop=e=>{
      e.preventDefault();
      if(!draggedPromptId||draggedPromptId===prompt.id)return;
      const from=s.prompts.findIndex(item=>item.id===draggedPromptId);
      const to=s.prompts.findIndex(item=>item.id===prompt.id);
      if(from<0||to<0)return;
      const [moved]=s.prompts.splice(from,1);
      s.prompts.splice(to,0,moved);
      save().catch(error=>{status.textContent=error.message});
    };

    const name=document.createElement('div');
    name.className='prompt-name';
    name.textContent=prompt.name;
    const description=document.createElement('div');
    description.className='prompt-description';
    description.textContent=prompt.description||'';
    const menuButton=document.createElement('button');
    menuButton.type='button';
    menuButton.className='prompt-menu-button';
    menuButton.textContent='⋮';
    const menu=document.createElement('div');
    menu.className='prompt-menu';
    menu.hidden=true;

    const actions=[
      ['✎','Bewerken',()=>openPromptModal(prompt)],
        ['⧉','Dupliceren',()=>{const copy={...prompt,id:crypto.randomUUID(),name:prompt.name+' kopie'};s.prompts.splice(index+1,0,copy);save().catch(error=>{status.textContent=error.message})}],
      ['↑','Omhoog',()=>movePrompt(prompt.id,-1)],
      ['↓','Omlaag',()=>movePrompt(prompt.id,1)],
      ['×','Verwijderen',()=>removePrompt(prompt.id)]
    ];
    for(const [icon,label,action] of actions){
      const item=document.createElement('button');
      item.type='button';
      item.setAttribute('aria-label',label);
      item.textContent=icon;
      const tooltip=document.createElement('span');
      tooltip.className='prompt-action-tooltip';
      tooltip.textContent=label;
      item.append(tooltip);
      item.onclick=()=>{closePromptMenus();action()};
      menu.append(item);
    }

    menuButton.onclick=()=>{
      const opening=menu.hidden;
      closePromptMenus(menu);
      menu.hidden=!opening;
    };

    card.append(name,description,menuButton);
    shell.append(card,menu);
    box.append(shell);
  });
}

function render(){
  const dark=s.theme==='dark'||(s.theme==='auto'&&media.matches);
  const t=themes[s.accent];
  const w=text[s.language];
  $('autoSend').checked=false;
  $('autoSend').disabled=true;
  $('autoSend').title=s.language==='en'
    ? 'Check attachments and send manually in LU Chat.'
    : 'Controleer bijlagen en verzend handmatig in LU Chat.';
  for(const [key,value] of Object.entries({
    '--canvas':dark?'#111722':'#f6f8fc',
    '--card':dark?'#1b2431':'#fff',
    '--soft':dark?'#222d3c':t.s,
    '--fg':dark?'#eef3fa':'#172033',
    '--muted':dark?'#aab6c9':'#68758a',
    '--line':dark?'#374356':'#e2e8f0',
    '--accent':t.a,
    '--strong':t.b,
    '--r1':t.r[0],
    '--r2':t.r[1],
    '--r3':t.r[2],
    '--r4':t.r[3]
  }))document.documentElement.style.setProperty(key,value);

  document.documentElement.lang=s.language;
  const tagline=$('tagline');
  if(tagline)tagline.textContent=w.tag;
  button.textContent=w.open;
  $('themeLabel').textContent=w.theme;
  $('compactLabel').textContent=w.compact;
  $('compactHelp').textContent=w.help;
  $('languageLabel').textContent=w.language;
  const tabs=document.querySelectorAll('.settings-tab');
  if(tabs[0])tabs[0].textContent=w.appearance;
  if(tabs[1])tabs[1].textContent=w.luchat;
  if(tabs[2])tabs[2].textContent=w.advanced;
  if($('colorsTitle'))$('colorsTitle').textContent=w.colors;
  const luLabels=document.querySelectorAll('#luchatPanel .row span');
  if(luLabels[0])luLabels[0].textContent=w.autoSend;
  if(luLabels[1])luLabels[1].textContent=w.window;
  if($('promptLibraryTitle'))$('promptLibraryTitle').textContent=w.prompts;
  if($('newPrompt'))$('newPrompt').textContent=w.newPrompt;
  if($('advancedText'))$('advancedText').textContent=w.advancedText;
  if($('promptNameLabel'))$('promptNameLabel').textContent=w.name;
  if($('promptDescriptionLabel'))$('promptDescriptionLabel').textContent=w.description;
  if($('promptTextLabel'))$('promptTextLabel').textContent=w.promptText;
  if($('cancelPrompt'))$('cancelPrompt').textContent=w.cancel;
  if($('savePrompt'))$('savePrompt').textContent=w.save;
  paintPalette();
  paintPrompts();
}

async function updateToolbarIcon(){
  const canvas=new OffscreenCanvas(128,128);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle=themes[s.accent].a;
  ctx.beginPath();
  ctx.roundRect(8,8,112,112,26);
  ctx.fill();
  ctx.fillStyle='#ffffff';
  ctx.font='900 72px Segoe UI';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.fillText('B',64,67);
  await chrome.action.setIcon({imageData:ctx.getImageData(0,0,128,128)});
}

function showUpdateBanner(version, releaseUrl, downloadUrl, assetName){
  const banner=$('updateBanner');
  if(!banner)return;

  const card=document.createElement('div');
  card.className='update-card';

  const title=document.createElement('div');
  title.className='update-card-title';
  title.textContent=s.language==='en'?'Update available':'Update beschikbaar';

  const versions=document.createElement('div');
  versions.className='update-card-versions';
  const currentLabel=s.language==='en'?'Current version':'Huidige versie';
  const latestLabel=s.language==='en'?'New version':'Nieuwe versie';
  const downloadLabel=s.language==='en'?'Download':'Download';
  const instruction=s.language==='en'
    ? 'Download and reload the extension.'
    : 'Download en reload de extensie.';
  versions.append(
    document.createTextNode(`${currentLabel}: `)
  );
  const current=document.createElement('strong');
  current.textContent=CURRENT_VERSION;
  versions.append(current,document.createElement('br'),
    document.createTextNode(`${latestLabel}: `));
  const latest=document.createElement('strong');
  latest.textContent=version;
  versions.append(latest,document.createElement('br'),
    document.createTextNode(`${downloadLabel}: `));
  const asset=document.createElement('strong');
  asset.textContent=assetName;
  versions.append(asset,document.createElement('br'),
    document.createTextNode(instruction));

  const actions=document.createElement('div');
  actions.className='update-card-actions';

  const download=document.createElement('a');
  download.href=downloadUrl;
  download.target='_blank';
  download.rel='noopener noreferrer';
  download.textContent=s.language==='en'
    ? 'Download update'
    : 'Update downloaden';

  const info=document.createElement('a');
  info.href='https://github.com/mest123/brightspace-downloader/releases/latest';
  info.target='_blank';
  info.rel='noopener noreferrer';
  info.textContent=s.language==='en'?'What’s new?':'Wat is nieuw?';

  actions.append(download,info);
  card.append(title,versions,actions);

  banner.replaceChildren(card);
  banner.hidden=false;
}

function isNewerVersion(latest, current){
  const latestParts=latest.split('.').map(part=>Number.parseInt(part,10));
  const currentParts=current.split('.').map(part=>Number.parseInt(part,10));
  if(latestParts.some(Number.isNaN)||currentParts.some(Number.isNaN))return false;

  const length=Math.max(latestParts.length,currentParts.length);
  for(let i=0;i<length;i++){
    const latestPart=latestParts[i]||0;
    const currentPart=currentParts[i]||0;
    if(latestPart!==currentPart)return latestPart>currentPart;
  }
  return false;
}

async function checkForUpdates(){
  try{
    const response=await fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
      {headers:{Accept:'application/vnd.github+json'}}
    );
    if(!response.ok)return;

    const release=await response.json();
    if(typeof release.tag_name !== 'string')return;

    const latestVersion=release.tag_name.replace(/^v/, '');
    const asset=Array.isArray(release.assets)
      ? release.assets.find(item=>{
          return typeof item.name==='string'
            && /^BrightspaceDownloader-.+\.zip$/i.test(item.name)
            && typeof item.browser_download_url==='string';
        })
      : null;
    if(typeof release.html_url === 'string'
      && asset
      && isNewerVersion(latestVersion,CURRENT_VERSION)){
      showUpdateBanner(latestVersion, release.html_url, asset.browser_download_url, asset.name);
    }
  }catch(error){
    console.error('Update check failed', error);
  }
}

async function save(){
  s=normalize({
    theme:$('theme').value,
    accent:s.accent,
    compact:$('compact').checked,
    language:$('language').value,
    autoSend:$('autoSend').checked,
    luChatWindow:$('luChatWindow').checked,
    prompts:s.prompts
  });
  await chrome.storage.local.set({settings:s});
  render();
  await updateToolbarIcon();
}

$('settingsToggle').onclick=()=>{
  panel.hidden=!panel.hidden;
  $('settingsToggle').setAttribute('aria-expanded',String(!panel.hidden));
};

for(const tab of document.querySelectorAll('.settings-tab')){
  tab.onclick=()=>{
    for(const item of document.querySelectorAll('.settings-tab'))item.classList.remove('active');
    tab.classList.add('active');
    $('appearancePanel').hidden=tab.dataset.tab!=='appearance';
    $('luchatPanel').hidden=tab.dataset.tab!=='luchat';
    $('advancedPanel').hidden=tab.dataset.tab!=='advanced';
  };
}

$('newPrompt').onclick=()=>openPromptModal();
$('cancelPrompt').onclick=closePromptModal;
$('promptModal').onclick=e=>{if(e.target===e.currentTarget)closePromptModal()};
$('savePrompt').onclick=async()=>{
  const name=$('promptName').value.trim();
  const description=$('promptDescription').value.trim();
  const prompt=$('promptText').value.trim();
  if(!name||!prompt)return;
  if(editingPromptId){
    s.prompts=s.prompts.map(item=>item.id===editingPromptId?{...item,name,description,prompt}:item);
  }else{
    s.prompts.push({id:crypto.randomUUID(),name,description,prompt});
  }
  closePromptModal();
  await save();
};

(async()=>{
  const x=await chrome.storage.local.get('settings');
  s=normalize({...defaults,...x.settings});
  $('theme').value=s.theme;
  $('compact').checked=s.compact;
  $('language').value=s.language;
  $('autoSend').checked=s.autoSend;
  $('luChatWindow').checked=s.luChatWindow;
  render();
  await updateToolbarIcon();
  await checkForUpdates();
})().catch(e=>status.textContent=e.message);

for(const id of ['theme','compact','language','autoSend','luChatWindow']){
  $(id).onchange=()=>save().catch(e=>status.textContent=e.message);
}

media.addEventListener('change',render);

button.onclick=async()=>{
  button.disabled=true;
  status.textContent='…';
  try{
    await save();
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(!tab?.id||!tab.url)throw Error(text[s.language].unsupported);
    const url=new URL(tab.url);
    if(url.origin !== 'https://brightspace.universiteitleiden.nl') {
      throw new Error(text[s.language].unsupported);
    }
    const message={type:'OPEN_BRIGHTSPACE_DOWNLOADER'};
    try{
      const reply=await chrome.tabs.sendMessage(tab.id,message);
      if(!reply?.ok)throw Error(reply?.error||'No response');
    }catch{
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
      const reply=await chrome.tabs.sendMessage(tab.id,message);
      if(!reply?.ok)throw Error(reply?.error||'No response after injecting content.js');
    }
    window.close();
  }catch(e){
    status.textContent=e.message;
    button.disabled=false;
  }
};

