// Общие элементы интерфейса и постоянные ключи приложения.
const $ = id => document.getElementById(id);
const tintableWatermarkPath='Public-Watermarks/WeazelNewsWatermarkmain.png';
const watermarkSettingsStorageKey='weazel-watermark-settings-v1';
const textStyleControlIds=new Set([
  'fontFamily','fontSize','textColor','textOutlineEnabled','textOutlineColor',
  'textOutlineWidth','textShadowEnabled','textShadowColor','textShadowBlur','textShadowSize'
]);
const watermarkPreferenceControlIds=new Set([
  'watermarkTitle','watermarkAuthors','showLogo','watermarkLogo','logoScale','logoColor',
  ...textStyleControlIds,'precisePosition'
]);
// Стилевые настройки создаются отдельно для названия и списка авторов,
// чтобы у каждой текстовой позиции был собственный набор параметров.
function createDefaultTextStyles() {
  return {
    titlePosition: { fontFamily: 'Arial', fontSize: 6.5, textColor: '#ffffff',
      outlineEnabled:false, outlineColor:'#000000', outlineWidth:2,
      shadowEnabled:true, shadowColor:'#000000', shadowBlur:4, shadowSize:100 },
    authorsPosition: { fontFamily: 'Arial', fontSize: 6.5, textColor: '#ffffff',
      outlineEnabled:false, outlineColor:'#000000', outlineWidth:2,
      shadowEnabled:true, shadowColor:'#000000', shadowBlur:4, shadowSize:100 }
  };
}
function createDefaultPhotoAdjustments() {
  return {
    exposure:0, contrast:0, highlights:0, shadows:0, temperature:0, tint:0,
    saturation:0, vibrance:0, vignette:0, vignettePosition:'middle-center',
    vignetteOffsetX:0, vignetteOffsetY:0, vignetteRadius:100,
    vignetteSoftness:65, vignetteShape:'ellipse', sharpness:0, grayscale:false
  };
}
// Единое состояние редактора: загруженные фотографии, активные слои,
// позиции, текстовые стили, настройки коррекции и вспомогательные данные drag-and-drop.
const state = { images: [], current: 0, watermark: null, watermarkCenterX: 0.5, toastTimer: null,
  titlePosition: 'bottom-left', authorsPosition: 'bottom-right', logoPosition: 'bottom-right',
  positionTarget: 'logoPosition', precisePositionEnabled: false, allowOverflow:true,
  extraTexts: [], extraLogos: [], extraSequence: 0, extraLogoDrawOrder: [],
  layerOrder:['titlePosition','authorsPosition','logoPosition'],
  textStyles: createDefaultTextStyles(),
  finePositions: { titlePosition: null, authorsPosition: null, logoPosition: null },
  previewBounds: null, hoveredPositionTarget: null, canvasDrag: null, dragGuides: null,
  lastBuiltInWatermarkPath: 'Public-Watermarks/WeazelNewsWatermarkmain.png',
  watermarkRequest: 0, customWatermarkUrl: null, watermarkTintCache: null,
  positionHoldFrame: null, positionHoldButton: null, positionHoldPointerId: null,
  positionHoldTarget: null, positionHoldLastTime: 0, suppressPositionClickUntil: 0,
  vignetteHoldFrame: null, vignetteHoldButton: null, vignetteHoldPointerId: null,
  vignetteHoldLastTime: 0, suppressVignetteClickUntil: 0, vignetteSmooth:false,
  photoAdjustments: createDefaultPhotoAdjustments(),
  photoQuality: {strength:0, scale:1},
  collage:{enabled:false,template:'columns-2',active:0,items:[],drag:null,bounds:{},visibleBounds:{},gap:0,lineStyle:'none',lineWidth:2,lineColor:'#ffffff',guides:true},
  previewFrame: null};
let editorUndoStack=[],editorRedoStack=[],editorHistoryTimer=null,lastEditorSnapshot=null;
let watermarkSaveTimer=null,restoringEditorSnapshot=false,pendingWatermarkPreferences=null;
const canvas = $('previewCanvas');
const ctx = canvas.getContext('2d');
// Определяет видимую границу непрозрачных пикселей логотипа.
// По ней вычисляется центр контента, который может отличаться от геометрического центра файла.
function visibleImageCenterX(image) {
  const scanCanvas=document.createElement('canvas');
  scanCanvas.width=image.naturalWidth;
  scanCanvas.height=image.naturalHeight;
  const scanCtx=scanCanvas.getContext('2d');
  if(!scanCtx) throw new Error('Не удалось создать временный canvas');
  scanCtx.drawImage(image,0,0);
  const {data,width,height}=scanCtx.getImageData(0,0,scanCanvas.width,scanCanvas.height);
  let minX=width,maxX=-1;
  for(let y=0;y<height;y++) {
    for(let x=0;x<width;x++) {
      if(data[(y*width+x)*4+3]!==0) {
        minX=Math.min(minX,x);
        maxX=Math.max(maxX,x);
      }
    }
  }
  if(maxX<minX) throw new Error('В изображении нет видимого логотипа');
  return (minX+maxX+1)/(2*width);
}
// Создаёт и кеширует одноцветную версию основного логотипа:
// яркость исходного изображения передаётся в выбранный пользователем цвет.
function getTintedWatermark(color) {
  const cached=state.watermarkTintCache;
  if(cached&&cached.image===state.watermark&&cached.color===color)return cached.canvas;
  const canvas=document.createElement('canvas');
  canvas.width=state.watermark.naturalWidth;
  canvas.height=state.watermark.naturalHeight;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw new Error('Не удалось создать цветовой слой логотипа');
  context.drawImage(state.watermark,0,0);
  const pixels=context.getImageData(0,0,canvas.width,canvas.height);
  const channels=color.slice(1).match(/.{2}/g).map(channel=>parseInt(channel,16));
  for(let i=0;i<pixels.data.length;i+=4) {
    const luminance=(pixels.data[i]*.2126+pixels.data[i+1]*.7152+pixels.data[i+2]*.0722)/255;
    pixels.data[i]=Math.round(channels[0]*luminance);
    pixels.data[i+1]=Math.round(channels[1]*luminance);
    pixels.data[i+2]=Math.round(channels[2]*luminance);
  }
  context.putImageData(pixels,0,0);
  state.watermarkTintCache={image:state.watermark,color,canvas};
  return canvas;
}
// То же преобразование для дополнительного логотипа конкретного слоя.
function getTintedExtraLogo(item) {
  if(item.tintCache&&item.tintCache.image===item.image&&item.tintCache.color===item.color)return item.tintCache.canvas;
  const canvas=document.createElement('canvas');
  canvas.width=item.image.naturalWidth||item.image.width;
  canvas.height=item.image.naturalHeight||item.image.height;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)return item.image;
  context.drawImage(item.image,0,0);
  const pixels=context.getImageData(0,0,canvas.width,canvas.height);
  const channels=item.color.slice(1).match(/.{2}/g).map(channel=>parseInt(channel,16));
  for(let i=0;i<pixels.data.length;i+=4) {
    const luminance=(pixels.data[i]*.2126+pixels.data[i+1]*.7152+pixels.data[i+2]*.0722)/255;
    pixels.data[i]=Math.round(channels[0]*luminance);
    pixels.data[i+1]=Math.round(channels[1]*luminance);
    pixels.data[i+2]=Math.round(channels[2]*luminance);
  }
  context.putImageData(pixels,0,0);
  item.tintCache={image:item.image,color:item.color,canvas};
  return canvas;
}
// Загружает логотип и игнорирует устаревшие асинхронные запросы
// по идентификатору watermarkRequest.
function loadWatermark(path) {
  const request=++state.watermarkRequest,image=new Image();
  state.watermark=null;
  if(state.images.length)schedulePreview();
  image.onload=()=>{
    if(request!==state.watermarkRequest)return;
    try {
      state.watermarkCenterX=visibleImageCenterX(image);
    } catch(error) {
      showToast(`Не удалось определить центр логотипа ${path}: ${error.message}`);
      return;
    }
    state.watermark=image;
    if(state.images.length)schedulePreview();
  };
  image.onerror=()=>{
    if(request!==state.watermarkRequest)return;
    showToast(`Не удалось загрузить логотип: ${path}`);
  };
  image.src=path;
}
function removeCustomWatermarkOption() {
  const url=state.customWatermarkUrl;
  if(!url)return;
  const select=$('watermarkLogo');
  const option=Array.from(select.options).find(item=>item.value===url);
  if(option&&option.selected)select.value=select.options[0].value;
  if(option)option.remove();
  const menuOption=Array.from($('watermarkLogoOptions').children).find(item=>item.dataset.value===url);
  if(menuOption)menuOption.remove();
  URL.revokeObjectURL(url);
  state.customWatermarkUrl=null;
}
function addCustomWatermarkOption(url,label) {
  const select=$('watermarkLogo'),wrapper=select.closest('.custom-select');
  const trigger=wrapper.querySelector('.custom-select-trigger');
  const item=document.createElement('button');
  item.type='button';
  item.className='custom-select-option';
  item.setAttribute('role','option');
  item.setAttribute('aria-selected','false');
  item.tabIndex=-1;
  item.dataset.value=url;
  item.textContent=label;
  item.addEventListener('click',()=>{
    select.value=url;
    select.dispatchEvent(new Event('input',{bubbles:true}));
    select.dispatchEvent(new Event('change',{bubbles:true}));
    trigger.focus();
    wrapper.classList.remove('open');
    trigger.setAttribute('aria-expanded','false');
  });
  $('watermarkLogoOptions').append(item);
}
function uploadWatermark(file) {
  if(!file)return;
  if(!file.type.startsWith('image/')) {
    showToast('Выберите файл изображения для водяного знака.');
    return;
  }
  removeCustomWatermarkOption();
  const url=URL.createObjectURL(file);
  const label=`Свой: ${file.name}`;
  const option=document.createElement('option');
  option.value=url;
  option.textContent=label;
  $('watermarkLogo').append(option);
  state.customWatermarkUrl=url;
  addCustomWatermarkOption(url,label);
  $('watermarkLogo').value=url;
  $('watermarkLogo').dispatchEvent(new Event('input',{bubbles:true}));
  $('watermarkLogo').dispatchEvent(new Event('change',{bubbles:true}));
  $('watermarkUploadName').textContent=`Выбран файл: ${file.name}`;
}

function showToast(message) {
  const el = $('toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
// Переключает вкладки и связанные панели инспектора.
function selectInspectorTab(name) {
  document.querySelectorAll('[data-inspector-tab]').forEach(button=>{
    button.classList.toggle('active',button.dataset.inspectorTab===name);
  });
  document.querySelectorAll('[data-inspector-pane]').forEach(pane=>{
    const active=pane.dataset.inspectorPane===name;
    pane.classList.toggle('active',active);
    pane.hidden=!active;
  });
}
document.querySelectorAll('[data-inspector-tab]').forEach(button=>{
  button.addEventListener('click',()=>selectInspectorTab(button.dataset.inspectorTab));
});
function selectLayer(target) {
  state.positionTarget=target;
  $('positionTarget').value=target;
  $('positionTarget').dispatchEvent(new Event('input',{bubbles:true}));
  $('positionTarget').dispatchEvent(new Event('change',{bubbles:true}));
  renderLayers();
}
// Формирует список слоёв и связывает операции выбора, удаления и сортировки
// с отдельными редакторами дополнительного текста и логотипов.
function renderLayers() {
  const list=$('layersList');
  if(!list)return;
  list.replaceChildren();
  const known=[
    ...[
    {id:'titlePosition',name:'Название',icon:'T'},
    {id:'authorsPosition',name:'Авторы',icon:'T'},
    {id:'logoPosition',name:'Основной логотип',icon:'Л'}
    ],
    ...state.extraTexts.map((item,index)=>({id:item.id,name:`Текст ${index+1}`,icon:'T',item,type:'text'}))
  ];
  state.layerOrder.forEach(id=>{
    const layer=known.find(item=>item.id===id); if(!layer)return;
    const row=document.createElement('button');
    row.type='button';row.draggable=true;row.dataset.layerId=layer.id;
    row.className='layer-row'+(state.positionTarget===layer.id?' active':'');
    row.innerHTML=`<span class="layer-icon">${layer.icon}</span><span class="layer-name">${layer.name}</span><span aria-hidden="true">›</span>`;
    row.addEventListener('click',()=>selectLayer(layer.id));
    row.addEventListener('dragstart',event=>{
      event.dataTransfer.setData('text/plain',layer.id);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend',()=>row.classList.remove('dragging'));
    row.addEventListener('dragover',event=>{
      event.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave',()=>row.classList.remove('drag-over'));
    row.addEventListener('drop',event=>{
      event.preventDefault();
      row.classList.remove('drag-over');
      const source=event.dataTransfer.getData('text/plain');
      reorderLayer(source,layer.id);
    });
    list.append(row);
  });
  const selectedExtraText=state.extraTexts.find(item=>item.id===state.positionTarget);
  if(selectedExtraText) {
    const editor=document.createElement('div');editor.className='layer-editor';
    const input=document.createElement('input');input.type='text';input.className='text-input';input.value=selectedExtraText.text;input.placeholder='Текст дополнительного поля';
    input.addEventListener('input',()=>{selectedExtraText.text=input.value;refresh();scheduleEditorHistory();});
    const remove=document.createElement('button');remove.type='button';remove.className='btn btn-secondary';remove.textContent='Удалить слой';
    remove.addEventListener('click',()=>removeExtraText(selectedExtraText.id));
    editor.append(input,remove);list.append(editor);
  }
  const selectedExtraLogo=state.extraLogos.find(item=>item.id===state.positionTarget);
  if(selectedExtraLogo) {
    const editor=document.createElement('div');editor.className='layer-editor';
    const catalogLabel=document.createElement('label');catalogLabel.className='field-label';catalogLabel.textContent='Из каталога';
    const catalog=document.createElement('select');catalog.className='select-input';
    catalog.innerHTML=
      '<option value="">Выбрать изображение</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermarkmain.png">Основной</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-1-light.png">Горизонтальный — светлый</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-1-dark.png">Горизонтальный — тёмный</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-2-light.png">Круглый — светлый</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-2-dark.png">Круглый — тёмный</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-3-light.png">Текстовый — светлый</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-3-dark.png">Текстовый — тёмный</option>'+
      '<option value="Public-Watermarks/WeazelNewsWatermark-4.png">Баннер</option>';
    catalog.value=selectedExtraLogo.catalogPath||'';
    catalog.addEventListener('change',()=>{
      const path=catalog.value;
      if(!path)return;
      if(selectedExtraLogo.url)URL.revokeObjectURL(selectedExtraLogo.url);
      selectedExtraLogo.url=null;selectedExtraLogo.catalogPath=path;
      selectedExtraLogo.name=catalog.options[catalog.selectedIndex].textContent;
      const image=new Image();
      image.onload=()=>{selectedExtraLogo.image=image;refresh();scheduleEditorHistory();};
      image.onerror=()=>showToast('Не удалось загрузить изображение из каталога');
      image.src=path;
      scheduleEditorHistory();
    });
    const label=document.createElement('label');label.className='logo-upload';
    label.innerHTML='<span class="logo-symbol">↑</span><span><b>Загрузить изображение</b><small>PNG, JPG, WEBP</small></span>';
    const input=document.createElement('input');input.type='file';input.accept='image/*';input.hidden=true;
    input.addEventListener('change',event=>{
      const file=event.target.files[0];if(!file)return;
      if(selectedExtraLogo.url)URL.revokeObjectURL(selectedExtraLogo.url);
      selectedExtraLogo.url=URL.createObjectURL(file);selectedExtraLogo.catalogPath='';selectedExtraLogo.name=file.name;
      catalog.value='';
      const image=new Image();image.onload=()=>{selectedExtraLogo.image=image;refresh();};image.src=selectedExtraLogo.url;
      scheduleEditorHistory();
    });
    label.append(input);
    const remove=document.createElement('button');remove.type='button';remove.className='btn btn-secondary';remove.textContent='Удалить слой';
    remove.addEventListener('click',()=>removeExtraLogo(selectedExtraLogo.id));
    editor.append(catalogLabel,catalog,label,remove);list.append(editor);
  }
}
function reorderLayer(source,target) {
  if(!source||source===target)return;
  const from=state.layerOrder.indexOf(source),to=state.layerOrder.indexOf(target);
  if(from<0||to<0)return;
  state.layerOrder.splice(from,1);
  state.layerOrder.splice(to,0,source);
  renderLayers();refresh();scheduleEditorHistory();scheduleWatermarkPreferenceSave();
}
$('addExtraTextLayer').addEventListener('click',()=>addExtraText());
window.addEventListener('error',event=>{
  console.error('Watermark Studio runtime error',event.error||event.message);
});
// Возвращает параметры стиля для нового дополнительного текстового слоя.
function defaultTextStyle() {
  return { fontFamily:'Arial', fontSize:6.5, textColor:'#ffffff',
    outlineEnabled:false, outlineColor:'#000000', outlineWidth:2,
    shadowEnabled:true, shadowColor:'#000000', shadowBlur:4, shadowSize:100 };
}
function nextExtraTarget(type) {
  state.extraSequence++;
  return `${type}${state.extraSequence}`;
}
function addPositionOption(target,label) {
  const select=$('positionTarget');
  if(Array.from(select.options).some(option=>option.value===target))return;
  select.add(new Option(label,target));
}
function addExtraText() {
  const target=nextExtraTarget('extraTextPosition');
  const item={id:target,text:'',position:'bottom-left',fine:null};
  state.extraTexts.push(item);
  state[target]=item.position;
  state.finePositions[target]=null;
  state.textStyles[target]=defaultTextStyle();
  if(!state.layerOrder.includes(target))state.layerOrder.push(target);
  addPositionOption(target,`Текст ${state.extraTexts.length}`);
  renderExtraItems();
  state.positionTarget=target;
  $('positionTarget').value=target;
  updateTargetEditor();
  updatePositionGrid();
  refresh();
}
function renderExtraItems() {
  const texts=$('extraTextsContainer');
  texts.replaceChildren();
  state.extraTexts.forEach((item,index)=>{
    const card=document.createElement('div');
    card.className='extra-item';
    card.innerHTML=`<div class="extra-item-heading"><b>Текст ${index+1}</b><button type="button" class="extra-remove" title="Удалить">×</button></div>
      <input class="text-input extra-text-input" type="text" placeholder="Введите текст">`;
    const input=card.querySelector('input');
    input.value=item.text;
    input.addEventListener('input',()=>{item.text=input.value;refresh();scheduleEditorHistory();});
    card.querySelector('.extra-remove').addEventListener('click',()=>removeExtraText(item.id));
    card.addEventListener('click',()=>{
      $('positionTarget').value=item.id;
      $('positionTarget').dispatchEvent(new Event('change',{bubbles:true}));
    });
    texts.append(card);
  });
  const logos=$('extraLogosContainer');
  logos.replaceChildren();
  state.extraLogos.forEach((item,index)=>{
    const card=document.createElement('div');
    card.className='extra-item';
    card.innerHTML=`<div class="extra-item-heading"><b>Ватермарк ${index+1}</b><button type="button" class="extra-remove" title="Удалить">×</button></div>
      <label class="extra-upload">Загрузить изображение<input type="file" accept="image/*" hidden></label>
      <small class="extra-upload-name">${item.name||'Изображение не выбрано'}</small>`;
    card.querySelector('input[type=file]').addEventListener('change',event=>{
      const file=event.target.files[0]; if(!file)return;
      if(item.url)URL.revokeObjectURL(item.url);
      item.url=URL.createObjectURL(file);item.name=file.name;
      const image=new Image();
      image.onload=()=>{item.image=image;refresh();};
      image.src=item.url;
      card.querySelector('.extra-upload-name').textContent=file.name;
      scheduleEditorHistory();
    });
    card.querySelector('.extra-remove').addEventListener('click',()=>removeExtraLogo(item.id));
    card.addEventListener('click',()=>{
      $('positionTarget').value=item.id;
      $('positionTarget').dispatchEvent(new Event('change',{bubbles:true}));
    });
    logos.append(card);
  });
  renderLayers();
}
function removeExtraText(id) {
  state.extraTexts=state.extraTexts.filter(item=>item.id!==id);
  state.layerOrder=state.layerOrder.filter(layerId=>layerId!==id);
  delete state[id];delete state.textStyles[id];delete state.finePositions[id];
  const option=Array.from($('positionTarget').options).find(option=>option.value===id);if(option)option.remove();
  if(state.positionTarget===id){state.positionTarget='logoPosition';$('positionTarget').value='logoPosition';}
  renderExtraItems();updateTargetEditor();refresh();scheduleEditorHistory();
}
function removeExtraLogo(id) {
  const item=state.extraLogos.find(item=>item.id===id);
  if(item&&item.url)URL.revokeObjectURL(item.url);
  state.extraLogos=state.extraLogos.filter(item=>item.id!==id);
  state.layerOrder=state.layerOrder.filter(layerId=>layerId!==id);
  state.extraLogoDrawOrder=state.extraLogoDrawOrder.filter(layerId=>layerId!==id);
  delete state[id];delete state.finePositions[id];
  const option=Array.from($('positionTarget').options).find(option=>option.value===id);if(option)option.remove();
  if(state.positionTarget===id){state.positionTarget='logoPosition';$('positionTarget').value='logoPosition';}
  renderExtraItems();updateTargetEditor();refresh();scheduleEditorHistory();
}
$('addExtraText').addEventListener('click',addExtraText);
// Обёртки для асинхронной загрузки файлов и проверки типов изображений.
function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => resolve({file, img, url, name:file.name});
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось открыть изображение')); };
    img.src = url;
  });
}
function isImageFile(file) {
  return file.type.startsWith('image/') || /\.(avif|bmp|gif|heic|heif|jpe?g|png|svg|tif{1,2}|webp)$/i.test(file.name);
}
function pastedImageFiles(clipboardData) {
  const files = Array.from(clipboardData.files || []).filter(isImageFile);
  if (files.length) return files;
  return Array.from(clipboardData.items || [])
    .filter(item => item.kind === 'file')
    .map(item => item.getAsFile())
    .filter(file => file && isImageFile(file));
}
async function addFiles(files) {
  const accepted = [...files].filter(isImageFile);
  if (!accepted.length) return showToast('Выберите файлы изображений.');
  let added = 0;
  for (const file of accepted) {
    try {
      const image=await fileToImage(file);
      image.photoAdjustments=createDefaultPhotoAdjustments();
      image.photoQuality={strength:0,scale:1};
      state.images.push(image);
      added++;
    }
    catch { showToast(`Не удалось открыть ${file.name}`); }
  }
  if (added) { state.current = state.images.length - added; updateUI(); showToast(`Добавлено фотографий: ${added}`); }
}
// Собирает текущее состояние интерфейса в объект настроек предпросмотра и экспорта.
function settings() {
  return {
    title:$('watermarkTitle').value.trim(),
    authors:$('watermarkAuthors').value.split(',').map(author=>author.trim()).filter(Boolean),
    titleStyle:state.textStyles.titlePosition,
    authorsStyle:state.textStyles.authorsPosition,
    textStyles:state.textStyles,
    showLogo:$('showLogo').checked,
    logoPath:$('watermarkLogo').value,
    logoScale:+$('logoScale').value,
    logoColor:$('watermarkLogo').value===tintableWatermarkPath?$('logoColor').value:null,
    titlePosition:state.titlePosition,
    authorsPosition:state.authorsPosition,
    logoPosition:state.logoPosition,
    extraTexts:state.extraTexts.map(item=>({...item,position:state[item.id]||item.position,style:state.textStyles[item.id]})),
    extraLogos:state.extraLogos.map(item=>({...item,position:state[item.id]||item.position})),
    extraLogoDrawOrder:state.extraLogoDrawOrder,
    layerOrder:state.layerOrder,
    precisePositionEnabled:state.precisePositionEnabled,
    allowOverflow:state.allowOverflow,
    finePositions:state.finePositions,
    qualityScale:state.photoQuality.scale
  };
}
function validPosition(value) {
  return ['top-left','top-center','top-right','middle-left','middle-center','middle-right',
    'bottom-left','bottom-center','bottom-right'].includes(value);
}
// Восстановление настроек объединяет сохранённые значения с актуальными элементами интерфейса.
function restoreTextStyle(target,savedStyle) {
  if(!savedStyle||typeof savedStyle!=='object')return;
  const style=state.textStyles[target];
  const fonts=['Arial','Verdana','Tahoma','Trebuchet MS','Georgia'];
  if(fonts.includes(savedStyle.fontFamily))style.fontFamily=savedStyle.fontFamily;
  if(Number.isFinite(savedStyle.fontSize))style.fontSize=clamp(savedStyle.fontSize,2,20);
  ['textColor','outlineColor','shadowColor'].forEach(key=>{
    if(typeof savedStyle[key]==='string'&&/^#[0-9a-f]{6}$/i.test(savedStyle[key]))style[key]=savedStyle[key];
  });
  ['outlineEnabled','shadowEnabled'].forEach(key=>{
    if(typeof savedStyle[key]==='boolean')style[key]=savedStyle[key];
  });
  if(Number.isFinite(savedStyle.outlineWidth))style.outlineWidth=clamp(savedStyle.outlineWidth,1,12);
  if(Number.isFinite(savedStyle.shadowBlur))style.shadowBlur=clamp(savedStyle.shadowBlur,0,20);
  if(Number.isFinite(savedStyle.shadowSize))style.shadowSize=clamp(savedStyle.shadowSize,50,300);
}
// Сравнивает сохранённые параметры с текущими значениями,
// чтобы предложить восстановление только при наличии реальных изменений.
function hasSavedWatermarkChanges(saved) {
  const defaultPositions={
    titlePosition:'bottom-left',
    authorsPosition:'bottom-right',
    logoPosition:'bottom-right'
  };
  if(typeof saved.title==='string'&&saved.title!=='')return true;
  if(typeof saved.authors==='string'&&saved.authors!=='')return true;
  if(saved.showLogo===false)return true;
  if(Number.isFinite(saved.logoScale)) {
    const isBanner=isBannerLogo(saved.logoPath);
    if(clamp(saved.logoScale,isBanner?10:50,isBanner?300:200)!==100)return true;
  }
  if(typeof saved.logoColor==='string'&&saved.logoColor.toLowerCase()!=='#ffffff')return true;
  if(typeof saved.logoPath==='string'&&saved.logoPath!=='Public-Watermarks/WeazelNewsWatermarkmain.png')return true;
  if(saved.precisePositionEnabled===true)return true;
  if(saved.allowOverflow===true)return true;
  if(Object.keys(defaultPositions).some(key=>validPosition(saved[key])&&saved[key]!==defaultPositions[key]))return true;
  const defaultTextStyles=createDefaultTextStyles();
  for(const target of ['titlePosition','authorsPosition']) {
    const savedStyle=saved.textStyles&&saved.textStyles[target];
    if(savedStyle&&Object.keys(defaultTextStyles[target]).some(key=>
      savedStyle[key]!==undefined&&savedStyle[key]!==defaultTextStyles[target][key]))return true;
  }
  return Boolean(saved.finePositions&&['titlePosition','authorsPosition','logoPosition'].some(key=>{
    const position=saved.finePositions[key];
    return position&&Number.isFinite(position.x)&&Number.isFinite(position.y);
  }));
}
// Применяет сохранённый набор настроек и проверяет его поля перед записью в state.
function applyWatermarkPreferences(saved) {
  if(typeof saved.title==='string')$('watermarkTitle').value=saved.title;
  if(typeof saved.authors==='string')$('watermarkAuthors').value=saved.authors;
  if(typeof saved.showLogo==='boolean')$('showLogo').checked=saved.showLogo;
  if(typeof saved.logoColor==='string'&&/^#[0-9a-f]{6}$/i.test(saved.logoColor))$('logoColor').value=saved.logoColor;
  const availableLogos=Array.from($('watermarkLogo').options).map(option=>option.value);
  if(availableLogos.includes(saved.logoPath)) {
    $('watermarkLogo').value=saved.logoPath;
    state.lastBuiltInWatermarkPath=saved.logoPath;
  }
  if(Number.isFinite(saved.logoScale)) {
    const banner=isBannerLogo($('watermarkLogo').value);
    $('logoScale').value=String(clamp(saved.logoScale,banner?10:50,banner?300:200));
  }
  ['titlePosition','authorsPosition','logoPosition'].forEach(key=>{
    if(validPosition(saved[key]))state[key]=saved[key];
  });
  ['titlePosition','authorsPosition'].forEach(key=>restoreTextStyle(key,saved.textStyles&&saved.textStyles[key]));
  if(saved.finePositions&&typeof saved.finePositions==='object') {
    ['titlePosition','authorsPosition','logoPosition'].forEach(key=>{
      const position=saved.finePositions[key];
      if(position&&Number.isFinite(position.x)&&Number.isFinite(position.y)) {
        state.finePositions[key]={x:clamp(position.x,0,100),y:clamp(position.y,0,100)};
      }
    });
  }
  if(typeof saved.precisePositionEnabled==='boolean') {
    state.precisePositionEnabled=saved.precisePositionEnabled;
    $('precisePosition').checked=saved.precisePositionEnabled;
  }
  if(typeof saved.allowOverflow==='boolean') {
    state.allowOverflow=saved.allowOverflow;
    $('allowOverflow').checked=saved.allowOverflow;
  }
}
// Формирует имя локального хранилища настроек и планирует отложенное сохранение,
// чтобы не выполнять запись при каждом событии ввода без необходимости.
function loadWatermarkPreferences() {
  let serialized;
  try {
    serialized=localStorage.getItem(watermarkSettingsStorageKey);
  } catch(error) {
    console.error('Unable to read saved watermark preferences',error);
    showToast('Не удалось прочитать сохранённые настройки watermark');
    return;
  }
  if(!serialized)return;
  let saved;
  try {
    saved=JSON.parse(serialized);
  } catch(error) {
    console.error('Saved watermark preferences are invalid JSON',error);
    showToast('Сохранённые настройки watermark повреждены');
    return;
  }
  if(!saved||saved.version!==1) {
    showToast('Версия сохранённых настроек watermark не поддерживается');
    return;
  }
  if(hasSavedWatermarkChanges(saved)) {
    pendingWatermarkPreferences=saved;
    return;
  }
  applyWatermarkPreferences(saved);
}
function restorePendingWatermarkPreferences() {
  if(!pendingWatermarkPreferences)return;
  applyWatermarkPreferences(pendingWatermarkPreferences);
  pendingWatermarkPreferences=null;
  $('watermarkLogo').dispatchEvent(new Event('input',{bubbles:true}));
  $('watermarkLogo').dispatchEvent(new Event('change',{bubbles:true}));
  updateTargetEditor();
  updateLogoColorEditor();
  updatePositionGrid();
  refresh();
  clearTimeout(editorHistoryTimer);
  editorHistoryTimer=null;
  editorUndoStack=[];
  editorRedoStack=[];
  initializeEditorHistory();
  $('restoreWatermarkDialog').close();
}
function discardPendingWatermarkPreferences() {
  if(!pendingWatermarkPreferences)return;
  try {
    localStorage.removeItem(watermarkSettingsStorageKey);
  } catch(error) {
    console.error('Unable to discard saved watermark preferences',error);
    showToast('Не удалось удалить сохранённые настройки watermark');
  }
  pendingWatermarkPreferences=null;
  $('restoreWatermarkDialog').close();
}
function preventRestoreDialogDismissal(event) {
  event.preventDefault();
}
$('restoreWatermarkSettings').addEventListener('click',restorePendingWatermarkPreferences);
$('discardWatermarkSettings').addEventListener('click',discardPendingWatermarkPreferences);
$('restoreWatermarkDialog').addEventListener('cancel',preventRestoreDialogDismissal);
function saveWatermarkPreferences() {
  const selectedLogo=$('watermarkLogo').value;
  const logoPath=selectedLogo.startsWith('blob:')
    ?state.lastBuiltInWatermarkPath
    :selectedLogo;
  const preferences={
    version:1,
    title:$('watermarkTitle').value,
    authors:$('watermarkAuthors').value,
    showLogo:$('showLogo').checked,
    logoPath,
    logoScale:+$('logoScale').value,
    logoColor:$('logoColor').value,
    titlePosition:state.titlePosition,
    authorsPosition:state.authorsPosition,
    logoPosition:state.logoPosition,
    textStyles:state.textStyles,
    finePositions:state.finePositions,
    precisePositionEnabled:state.precisePositionEnabled,
    allowOverflow:state.allowOverflow
  };
  try {
    localStorage.setItem(watermarkSettingsStorageKey,JSON.stringify(preferences));
  } catch(error) {
    console.error('Unable to save watermark preferences',error);
    showToast('Не удалось сохранить настройки watermark в браузере');
  }
}
// Отложенное сохранение накапливает изменения ввода и записывает состояние одним таймером.
function scheduleWatermarkPreferenceSave() {
  if(restoringEditorSnapshot)return;
  clearTimeout(watermarkSaveTimer);
  watermarkSaveTimer=setTimeout(saveWatermarkPreferences,250);
}
function positionParts(position) {
  const [vertical,horizontal]=position.split('-');
  return {vertical,horizontal};
}
function anchorX(w,pad,horizontal,blockWidth) {
  if(horizontal==='left') return pad;
  if(horizontal==='right') return w-pad-blockWidth;
  return (w-blockWidth)/2;
}
function anchorY(h,pad,vertical,blockHeight) {
  if(vertical==='top') return pad;
  if(vertical==='bottom') return h-pad-blockHeight;
  return (h-blockHeight)/2;
}
function wrapText(targetCtx,text,maxWidth) {
  const lines=[];let line='';
  for(const word of String(text||'').split(/\s+/).filter(Boolean)) {
    const candidate=line?`${line} ${word}`:word;
    if(targetCtx.measureText(candidate).width<=maxWidth){line=candidate;continue;}
    if(line)lines.push(line);
    line=word;
  }
  if(line)lines.push(line);
  return lines;
}
function wrapAuthors(targetCtx, authors, maxWidth) {
  const lines=[];
  let line='';
  authors.forEach((author,authorIndex)=>{
    const words=author.split(/\s+/).filter(Boolean);
    words.forEach((word,wordIndex)=>{
      const authorSeparator=authorIndex>0&&wordIndex===0;
      const separator=line?(authorSeparator?', ':' '):'';
      const candidate=line+separator+word;
      if(targetCtx.measureText(candidate).width<=maxWidth) {
        line=candidate;
        return;
      }
      if(line) lines.push(authorSeparator?`${line},`:line);
      line=word;
    });
  });
  if(line) lines.push(line);
  return lines;
}
function clamp(value,min,max){return Math.min(max,Math.max(min,value))}
function fineCoordinate(value,start,available,size) {
  if(state.allowOverflow) {
    const overflowStart=-size*.9;
    const overflowEnd=start+available+start-size*.1;
    return overflowStart+(overflowEnd-overflowStart)*clamp(value,0,100)/100;
  }
  const travel=Math.max(0,available-size);
  return start+travel*value/100;
}
function fineTextX(left,blockWidth,lineWidth,alignment) {
  if(alignment==='center') return left+(blockWidth-lineWidth)/2;
  if(alignment==='right') return left+blockWidth-lineWidth;
  return left;
}
function finePositionForBounds(x,y,width,height,padX,padY,w,h) {
  if(state.allowOverflow) {
    const xStart=-width*.9,xEnd=w-width*.1;
    const yStart=-height*.9,yEnd=h-height*.1;
    return {
      x:clamp((x-xStart)/Math.max(1,xEnd-xStart)*100,0,100),
      y:clamp((y-yStart)/Math.max(1,yEnd-yStart)*100,0,100)
    };
  }
  return {
    x:clamp((x-padX)/Math.max(1,w-2*padX-width)*100,0,100),
    y:clamp((y-padY)/Math.max(1,h-2*padY-height)*100,0,100)
  };
}
// Текстовые эффекты масштабируются относительно размера холста,
// поэтому внешний вид остаётся пропорциональным при изменении разрешения.
function applyTextEffects(targetCtx, style, w, h) {
  targetCtx.shadowColor=style.shadowEnabled?style.shadowColor:'rgba(0,0,0,0)';
  targetCtx.shadowBlur=style.shadowEnabled
    ?Math.max(0,style.shadowBlur*style.shadowSize/100*Math.min(w,h)/500)
    :0;
  targetCtx.shadowOffsetX=0;
  targetCtx.shadowOffsetY=0;
  targetCtx.strokeStyle=style.outlineColor;
  targetCtx.lineWidth=style.outlineEnabled
    ?Math.max(1,style.outlineWidth*Math.min(w,h)/500)
    :0;
  targetCtx.lineJoin='round';
}
function drawTextLine(targetCtx, line, x, y, maxWidth, style) {
  if(style.outlineEnabled)targetCtx.strokeText(line,x,y,maxWidth);
  targetCtx.fillText(line,x,y,maxWidth);
}
// Отрисовка всех водяных знаков: стандартный логотип, дополнительные логотипы
// и текстовые слои в порядке их наложения в state.layerOrder.
function drawWatermark(targetCtx, w, h, s) {
  const padX=Math.max(8,w*.04), padY=Math.max(8,h*.04);
  const previousPreviewBounds=targetCtx===ctx?state.previewBounds:null;
  const logoImage=state.watermark&&s.logoColor?getTintedWatermark(s.logoColor):state.watermark;
  let logoW=0,logoH=0;
  if(logoImage) {
    const ratio=(logoImage.naturalWidth||logoImage.width)/(logoImage.naturalHeight||logoImage.height);
    const scale=s.logoScale/100;
    const isBanner=s.logoPath&&/WeazelNewsWatermark-4(?:\.[^/]*)?$/.test(s.logoPath);
    if(isBanner) {
      const availableWidth=w-2*padX;
      logoW=availableWidth*.92*scale;
      logoH=logoW/ratio;
    } else {
      logoW=Math.min(w*.15*scale,h*.30*ratio*scale);
      logoH=logoW/ratio;
    }
  }
  const baseFont=Math.max(12,Math.min(w,h)*s.titleStyle.fontSize/100);
  const titleLineHeight=baseFont*1.15;
  const titleLines=[];
  const titlePosition=positionParts(s.titlePosition);
  const titleMaxWidth=titlePosition.horizontal==='center'?w-2*padX:Math.max(0,w/2-padX);
  targetCtx.save();
  targetCtx.font=`600 ${baseFont}px "${s.titleStyle.fontFamily}", Arial, sans-serif`;
  let titleLine='';
  for(const word of s.title.split(/\s+/).filter(Boolean)) {
    const candidate=titleLine?`${titleLine} ${word}`:word;
    if(targetCtx.measureText(candidate).width<=titleMaxWidth) {
      titleLine=candidate;
      continue;
    }
    if(titleLine) titleLines.push(titleLine);
    titleLine='';
    if(targetCtx.measureText(word).width<=titleMaxWidth) {
      titleLine=word;
      continue;
    }
    for(const character of word) {
      if(titleLine&&targetCtx.measureText(titleLine+character).width>titleMaxWidth) {
        titleLines.push(titleLine);
        titleLine='';
      }
      titleLine+=character;
    }
  }
  if(titleLine) titleLines.push(titleLine);
  const authorSize=s.authorsStyle.fontSize;
  const authorFont=authorSize<=10
    ?Math.max(10,Math.min(w*.025,Math.min(w,h)*authorSize/100*.69))
    :Math.max(10,Math.min(w*.025,Math.min(w,h)*.1*.69))*authorSize/10;
  const authorLineHeight=authorFont*1.15;
  targetCtx.font=`600 ${authorFont}px "${s.authorsStyle.fontFamily}", Arial, sans-serif`;
  const authorWidth=Math.max(0,w*.25-padX);
  const authorLines=wrapAuthors(targetCtx,s.authors,authorWidth);
  const authorBlockHeight=authorLines.length?authorFont+(authorLines.length-1)*authorLineHeight:0;
  const drawLogo=s.showLogo&&logoImage;
  const titleBlockHeight=titleLines.length*titleLineHeight;
  const titleAnchorX=titlePosition.horizontal==='left'?padX:(titlePosition.horizontal==='right'?w-padX:w/2);
  const titleTop=anchorY(h,padY,titlePosition.vertical,titleBlockHeight);
  targetCtx.font=`700 ${baseFont}px "${s.titleStyle.fontFamily}", Arial, sans-serif`;
  const titleBlockWidth=titleLines.length?Math.max(...titleLines.map(line=>targetCtx.measureText(line).width)):0;
  const titleLeft=titlePosition.horizontal==='left'?titleAnchorX:(titlePosition.horizontal==='right'?titleAnchorX-titleBlockWidth:titleAnchorX-titleBlockWidth/2);
  const authorsPosition=positionParts(s.authorsPosition);
  const authorsAnchorX=authorsPosition.horizontal==='left'?padX:(authorsPosition.horizontal==='right'?w-padX:w/2);
  targetCtx.font=`600 ${authorFont}px "${s.authorsStyle.fontFamily}", Arial, sans-serif`;
  const authorBlockWidth=authorLines.length?Math.max(...authorLines.map(line=>targetCtx.measureText(line).width)):0;
  let authorLeft=authorsPosition.horizontal==='left'?authorsAnchorX:(authorsPosition.horizontal==='right'?authorsAnchorX-authorBlockWidth:authorsAnchorX-authorBlockWidth/2);
  let authorTop=anchorY(h,padY,authorsPosition.vertical,authorBlockHeight);
  const logoPosition=positionParts(s.logoPosition);
  const logoLeft=anchorX(w,padX,logoPosition.horizontal,logoW);
  let logoTop=anchorY(h,padY,logoPosition.vertical,logoH);
  if(authorLines.length&&drawLogo&&s.authorsPosition===s.logoPosition) {
    const gap=Math.max(4,h*.006);
    const groupHeight=authorBlockHeight+gap+logoH;
    const groupTop=anchorY(h,padY,authorsPosition.vertical,groupHeight);
    logoTop=groupTop;
    authorTop=groupTop+logoH+gap;
  }
  const bounds={
    titlePosition:{x:titleLeft,y:titleTop,width:titleBlockWidth,height:titleBlockHeight},
    authorsPosition:{x:authorLeft,y:authorTop,width:authorBlockWidth,height:authorBlockHeight},
    logoPosition:{x:logoLeft,y:logoTop,width:logoW,height:logoH}
  };
  s.extraTexts.forEach(item=>{
    const style=s.textStyles[item.id]||defaultTextStyle();
    const size=Math.max(12,Math.min(w,h)*style.fontSize/100);
    targetCtx.save();
    targetCtx.font=`600 ${size}px "${style.fontFamily}", Arial, sans-serif`;
    const pos=positionParts(state[item.id]||item.position);
    const maxWidth=pos.horizontal==='center'?w-2*padX:Math.max(0,w/2-padX);
    item.lines=wrapText(targetCtx,item.text,maxWidth);
    item.fontSize=size;
    targetCtx.restore();
    const lineHeight=size*1.15;
    const height=item.lines.length*lineHeight;
    const width=item.lines.length?Math.max(...item.lines.map(line=>targetCtx.measureText(line).width)):0;
    const ax=pos.horizontal==='left'?padX:(pos.horizontal==='right'?w-padX:w/2);
    const x=pos.horizontal==='left'?ax:(pos.horizontal==='right'?ax-width:ax-width/2);
    const y=anchorY(h,padY,pos.vertical,height);
    bounds[item.id]={x,y,width,height};
  });
  s.extraLogos.forEach(item=>{
    if(!item.image)return;
    const ratio=(item.image.naturalWidth||item.image.width)/(item.image.naturalHeight||item.image.height);
    const iw=Math.min(w*.15*item.scale/100,h*.30*ratio*item.scale/100);
    const ih=iw/ratio;
    const pos=positionParts(state[item.id]||item.position);
    bounds[item.id]={x:anchorX(w,padX,pos.horizontal,iw),y:anchorY(h,padY,pos.vertical,ih),width:iw,height:ih};
  });
  if(s.precisePositionEnabled) {
    Object.keys(bounds).forEach(key=>{
      const box=bounds[key];
      const previousBox=previousPreviewBounds&&previousPreviewBounds[key];
      const wasEmpty=previousBox&&(!previousBox.width||!previousBox.height);
      if(box.width&&box.height&&(key!=='logoPosition'||drawLogo)&&(!s.finePositions[key]||wasEmpty)) {
        state.finePositions[key]=finePositionForBounds(box.x,box.y,box.width,box.height,padX,padY,w,h);
      }
    });
  }
  const positions={};
  Object.keys(bounds).forEach(key=>{
    const box=bounds[key],fine=s.precisePositionEnabled&&s.finePositions[key];
    positions[key]=fine?{
      x:fineCoordinate(fine.x,padX,w-2*padX,box.width),
      y:fineCoordinate(fine.y,padY,h-2*padY,box.height)
    }:{x:box.x,y:box.y};
  });
  if(targetCtx===ctx) {
    state.previewBounds=Object.fromEntries(Object.keys(bounds).map(key=>[
      key,{...bounds[key],...positions[key]}
    ]));
  }
  targetCtx.textBaseline='middle';
  const drawLogoLayer=()=>{
    if(drawLogo)targetCtx.drawImage(logoImage,positions.logoPosition.x,positions.logoPosition.y,logoW,logoH);
  };
  const drawTitleLayer=()=>{
    if(!titleLines.length)return;
    targetCtx.font=`700 ${baseFont}px "${s.titleStyle.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign=s.precisePositionEnabled?'left':titlePosition.horizontal;
    targetCtx.fillStyle=s.titleStyle.textColor;
    applyTextEffects(targetCtx,s.titleStyle,w,h);
    titleLines.forEach((line,index)=>{
      const x=s.precisePositionEnabled?fineTextX(positions.titlePosition.x,titleBlockWidth,targetCtx.measureText(line).width,titlePosition.horizontal):(titlePosition.horizontal==='left'?titleAnchorX:(titlePosition.horizontal==='right'?w-padX:w/2));
      const y=s.precisePositionEnabled?positions.titlePosition.y+titleLineHeight/2:titleTop+titleLineHeight/2;
      drawTextLine(targetCtx,line,x,y+index*titleLineHeight,titleMaxWidth,s.titleStyle);
    });
  };
  const drawAuthorsLayer=()=>{
    if(!authorLines.length)return;
    targetCtx.font=`600 ${authorFont}px "${s.authorsStyle.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign=s.precisePositionEnabled?'left':authorsPosition.horizontal;
    targetCtx.fillStyle=s.authorsStyle.textColor;
    applyTextEffects(targetCtx,s.authorsStyle,w,h);
    authorLines.forEach((line,index)=>{
      const x=s.precisePositionEnabled?fineTextX(positions.authorsPosition.x,authorBlockWidth,targetCtx.measureText(line).width,authorsPosition.horizontal):(authorsPosition.horizontal==='left'?authorsAnchorX:(authorsPosition.horizontal==='right'?w-padX:w/2));
      const y=s.precisePositionEnabled?positions.authorsPosition.y+authorFont/2:authorTop+authorFont/2;
      drawTextLine(targetCtx,line,x,y+index*authorLineHeight,authorWidth,s.authorsStyle);
    });
  };
  const drawExtraText=(item)=>{
    const style=s.textStyles[item.id]||defaultTextStyle();
    if(!item.lines||!item.lines.length)return;
    const pos=positionParts(state[item.id]||item.position),box=positions[item.id];
    targetCtx.save();
    targetCtx.font=`600 ${item.fontSize}px "${style.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign=s.precisePositionEnabled?'left':pos.horizontal;
    targetCtx.fillStyle=style.textColor;
    applyTextEffects(targetCtx,style,w,h);
    item.lines.forEach((line,index)=>{
      const x=s.precisePositionEnabled?box.x:(pos.horizontal==='left'?padX:(pos.horizontal==='right'?w-padX:w/2));
      const y=s.precisePositionEnabled?box.y+item.fontSize*.575:box.y+item.fontSize*.575+index*item.fontSize*1.15;
      drawTextLine(targetCtx,line,x,y,w,style);
    });
    targetCtx.restore();
  };
  const drawExtraLogo=(item)=>{
    if(!item.image)return;
    const box=positions[item.id];if(!box)return;
    targetCtx.drawImage(item.color?getTintedExtraLogo(item):item.image,box.x,box.y,box.width,box.height);
  };
  const knownIds=['titlePosition','authorsPosition','logoPosition',...s.extraTexts.map(item=>item.id),...s.extraLogos.map(item=>item.id)];
  const layerOrder=Array.isArray(s.layerOrder)?[...s.layerOrder,...knownIds.filter(id=>!s.layerOrder.includes(id))]:knownIds;
  [...layerOrder].reverse().forEach(id=>{
    if(id==='titlePosition')drawTitleLayer();
    else if(id==='authorsPosition')drawAuthorsLayer();
    else if(id==='logoPosition')drawLogoLayer();
    else {const text=s.extraTexts.find(item=>item.id===id);if(text)drawExtraText(text);const logo=s.extraLogos.find(item=>item.id===id);if(logo)drawExtraLogo(logo);}
  });
  targetCtx.restore();
}
// Улучшение качества применяется к рабочему холсту и не меняет исходный файл.
function enhancePhotoQuality(targetCtx) {
  const canvas=targetCtx.canvas;
  const {strength}=state.photoQuality;
  if(!strength)return;
  const imageData=targetCtx.getImageData(0,0,canvas.width,canvas.height);
  const source=new Uint8ClampedArray(imageData.data);
  const data=imageData.data;
  const width=canvas.width,height=canvas.height;
  const denoise=Math.min(.28,0.12+strength/100*.16);
  const sharpen=.22+strength/100*.75;

  for(let y=0;y<height;y++) {
    for(let x=0;x<width;x++) {
      const i=(y*width+x)*4;
      for(let channel=0;channel<3;channel++) {
        let neighborSum=source[i+channel]*4;
        let neighborCount=4;
        if(y>0){neighborSum+=source[i-width*4+channel];neighborCount++}
        if(y<height-1){neighborSum+=source[i+width*4+channel];neighborCount++}
        if(x>0){neighborSum+=source[i-4+channel];neighborCount++}
        if(x<width-1){neighborSum+=source[i+4+channel];neighborCount++}
        const neighborAverage=neighborSum/neighborCount;
        const denoised=source[i+channel]*(1-denoise)+neighborAverage*denoise;
        data[i+channel]=clamp(denoised,0,255);
      }
    }
  }

  const denoisedCopy=new Uint8ClampedArray(data);
  for(let y=1;y<height-1;y++) {
    for(let x=1;x<width-1;x++) {
      const i=(y*width+x)*4;
      for(let channel=0;channel<3;channel++) {
        const center=denoisedCopy[i+channel];
        const neighborAverage=(denoisedCopy[i-4+channel]+denoisedCopy[i+4+channel]+denoisedCopy[i-width*4+channel]+denoisedCopy[i+width*4+channel])/4;
        data[i+channel]=clamp(center+(center-neighborAverage)*sharpen,0,255);
      }
    }
  }
  targetCtx.putImageData(imageData,0,0);
}
// Применяет групповые коррекции фотографии из state.photoAdjustments.
function applyPhotoAdjustments(targetCtx,adjustments) {
  const a=adjustments||state.photoAdjustments;
  if(!a.exposure&&!a.contrast&&!a.highlights&&!a.shadows&&!a.temperature&&!a.tint&&!a.saturation&&!a.vibrance&&!a.vignette&&!a.sharpness&&!a.grayscale)return;
  const canvas=targetCtx.canvas;
  const imageData=targetCtx.getImageData(0,0,canvas.width,canvas.height);
  const data=imageData.data;
  const exposure=Math.pow(2,a.exposure/100);
  const contrastAmount=a.contrast/100;
  const contrast=contrastAmount>=0
    ?1+contrastAmount*.45
    :1+contrastAmount*.55;
  const saturation=1+a.saturation/100;
  const vibrance=a.vibrance/100;
  const temperature=a.temperature/100;
  const tint=a.tint/100;
  const highlights=a.highlights/100;
  const shadows=a.shadows/100;
  const vignette=a.vignette/100;
  const [vignetteVertical,vignetteHorizontal]=a.vignettePosition.split('-');
  const baseCx=vignetteHorizontal==='left'?0.18:(vignetteHorizontal==='right'?0.82:0.5);
  const baseCy=vignetteVertical==='top'?0.18:(vignetteVertical==='bottom'?0.82:0.5);
  const cx=clamp((baseCx+a.vignetteOffsetX/100*.5)*canvas.width,0,canvas.width-1);
  const cy=clamp((baseCy+a.vignetteOffsetY/100*.5)*canvas.height,0,canvas.height-1);
  const radius=a.vignetteRadius/100;
  const softness=clamp(a.vignetteSoftness/100,.01,1);
  const widthRadius=Math.max(1,(a.vignetteShape==='circle'?Math.min(canvas.width,canvas.height):canvas.width)*.5*radius);
  const heightRadius=Math.max(1,(a.vignetteShape==='circle'?Math.min(canvas.width,canvas.height):canvas.height)*.5*radius);

  for(let i=0;i<data.length;i+=4) {
    let r=data[i]*exposure,g=data[i+1]*exposure,b=data[i+2]*exposure;
    const sourceLuminance=0.2126*r+0.7152*g+0.0722*b;
    const adjustedLuminance=128+(sourceLuminance-128)*contrast;
    const lumaScale=sourceLuminance>1
      ?clamp(adjustedLuminance/sourceLuminance,.35,2.5)
      :1;
    r*=lumaScale;
    g*=lumaScale;
    b*=lumaScale;

    r+=temperature*32;
    b-=temperature*32;
    g+=tint*18;

    let luminance=0.2126*r+0.7152*g+0.0722*b;
    const highlightWeight=clamp((luminance-95)/120,0,1);
    const shadowWeight=1-clamp(luminance/150,0,1);
    const tonalAmount=shadows*shadowWeight*52+highlights*highlightWeight*52;
    const tonedLuminance=clamp(luminance+tonalAmount,0,255);
    const toneScale=luminance>1
      ?clamp(tonedLuminance/luminance,.35,2)
      :1;
    r*=toneScale;
    g*=toneScale;
    b*=toneScale;

    if(a.grayscale) {
      const gray=0.2126*r+0.7152*g+0.0722*b;
      r=g=b=gray;
    } else {
      luminance=0.2126*r+0.7152*g+0.0722*b;
      const max=Math.max(r,g,b),min=Math.min(r,g,b);
      const saturationMask=(max-min)/(max||1);
      const vibranceFactor=vibrance*(1-saturationMask);
      r=luminance+(r-luminance)*(saturation+vibranceFactor);
      g=luminance+(g-luminance)*(saturation+vibranceFactor);
      b=luminance+(b-luminance)*(saturation+vibranceFactor);
    }

    if(vignette) {
      const px=(i/4)%canvas.width,py=Math.floor((i/4)/canvas.width);
      let normalizedDistance;
      if(a.vignetteShape==='rect') {
        const dx=Math.abs(px-cx)/widthRadius;
        const dy=Math.abs(py-cy)/heightRadius;
        normalizedDistance=Math.max(dx,dy);
      } else if(a.vignetteShape==='horizontal-band') {
        normalizedDistance=Math.abs(py-cy)/heightRadius;
      } else if(a.vignetteShape==='vertical-band') {
        normalizedDistance=Math.abs(px-cx)/widthRadius;
      } else {
        const dx=(px-cx)/widthRadius;
        const dy=(py-cy)/heightRadius;
        normalizedDistance=Math.sqrt(dx*dx+dy*dy);
      }
      let darkening;
      if(a.vignettePosition==='middle-center' && (a.vignetteShape==='ellipse'||a.vignetteShape==='circle'||a.vignetteShape==='rect')) {
        const innerEdge=clamp(1-softness*.85,.15,1);
        const falloff=clamp((normalizedDistance-innerEdge)/(1-innerEdge||1),0,1);
        darkening=Math.pow(falloff,clamp(1.8-softness,.8,1.8))*vignette;
      } else {
        const proximity=clamp(1-normalizedDistance,0,1);
        const edgePower=.35+(1-softness)*1.35;
        darkening=Math.pow(proximity,edgePower)*vignette;
      }
      r*=1-darkening;g*=1-darkening;b*=1-darkening;
    }
    data[i]=clamp(r,0,255);
    data[i+1]=clamp(g,0,255);
    data[i+2]=clamp(b,0,255);
  }

  if(a.sharpness) {
    const copy=new Uint8ClampedArray(data);
    const amount=a.sharpness/100*1.15;
    for(let y=1;y<canvas.height-1;y++) {
      for(let x=1;x<canvas.width-1;x++) {
        const i=(y*canvas.width+x)*4;
        for(let c=0;c<3;c++) {
          const average=(copy[i-4+c]+copy[i+4+c]+copy[i-canvas.width*4+c]+copy[i+canvas.width*4+c])/4;
          data[i+c]=clamp(copy[i+c]+(copy[i+c]-average)*amount,0,255);
        }
      }
    }
  }
  targetCtx.putImageData(imageData,0,0);
}
function collageLayouts(template,count) {
  if(template==='columns-2')return [{x:0,y:0,w:.5,h:1},{x:.5,y:0,w:.5,h:1}];
  if(template==='rows-2')return [{x:0,y:0,w:1,h:.5},{x:0,y:.5,w:1,h:.5}];
  if(template==='diagonal-2')return [{x:0,y:0,w:.64,h:.60},{x:.36,y:.40,w:.64,h:.60}];
  if(template==='one-left-2')return [{x:0,y:0,w:.64,h:1},{x:.64,y:0,w:.36,h:1}];
  if(template==='one-right-2')return [{x:0,y:0,w:.36,h:1},{x:.36,y:0,w:.64,h:1}];
  if(template==='columns-3')return [{x:0,y:0,w:1/3,h:1},{x:1/3,y:0,w:1/3,h:1},{x:2/3,y:0,w:1/3,h:1}];
  if(template==='one-left-3')return [{x:0,y:0,w:.64,h:1},{x:.64,y:0,w:.36,h:.5},{x:.64,y:.5,w:.36,h:.5}];
  if(template==='one-right-3')return [{x:0,y:0,w:.36,h:.5},{x:0,y:.5,w:.36,h:.5},{x:.36,y:0,w:.64,h:1}];
  if(template==='top-3')return [{x:0,y:0,w:1,h:.5},{x:0,y:.5,w:.5,h:.5},{x:.5,y:.5,w:.5,h:.5}];
  if(template==='grid-4')return [{x:0,y:0,w:.5,h:.5},{x:.5,y:0,w:.5,h:.5},{x:0,y:.5,w:.5,h:.5},{x:.5,y:.5,w:.5,h:.5}];
  if(template==='one-left-4')return [{x:0,y:0,w:.64,h:1},{x:.64,y:0,w:.36,h:1/3},{x:.64,y:1/3,w:.36,h:1/3},{x:.64,y:2/3,w:.36,h:1/3}];
  const cols=count<=2?2:count<=4?2:Math.ceil(Math.sqrt(count));
  const rows=Math.ceil(count/cols);
  return Array.from({length:count},(_,i)=>{
    const c=i%cols,r=Math.floor(i/cols);
    return {x:c/cols,y:r/rows,w:1/cols,h:1/rows};
  });
}
function ensureCollageTransforms() {
  state.images.forEach((_,index)=>{
    if(!state.collage.items[index])state.collage.items[index]={scale:100,rotation:0,offsetX:0,offsetY:0};
  });
  state.collage.items.length=state.images.length;
}
function collageMaxCount(template) {
  if(template==='grid-4'||template==='one-left-4')return 4;
  if(template.includes('-3')||template==='top-3')return 3;
  if(template.includes('-2'))return 2;
  return 12;
}
function renderCollage(targetCtx,maxWidth,maxHeight,exportScale=1) {
  ensureCollageTransforms();
  const previewScale=maxWidth>0&&maxHeight>0?Math.min(1,maxWidth/1200,maxHeight/900):1;
  const scale=exportScale>1?exportScale:previewScale;
  const w=Math.max(1,Math.round(1200*scale)),h=Math.max(1,Math.round(900*scale));
  targetCtx.canvas.width=w;targetCtx.canvas.height=h;
  targetCtx.fillStyle='#101827';targetCtx.fillRect(0,0,w,h);
  const count=Math.min(state.images.length,collageMaxCount(state.collage.template));
  const layouts=collageLayouts(state.collage.template,count);
  state.collage.bounds={};
  state.collage.visibleBounds={};
  const gapRatio=state.collage.gap/100;
  const gapX=w*gapRatio,gapY=h*gapRatio;
  layouts.forEach((rect,i)=>{
    const item=state.images[i];
    if(!item)return;
    const x=rect.x*w+gapX/2,y=rect.y*h+gapY/2,cw=rect.w*w-gapX,ch=rect.h*h-gapY;
    const transform=state.collage.items[i];
    const source=item.img,sw=source.naturalWidth||source.width,sh=source.naturalHeight||source.height;
    targetCtx.save();
    targetCtx.beginPath();targetCtx.rect(x,y,cw,ch);targetCtx.clip();
    const baseScale=Math.max(cw/sw,ch/sh)*transform.scale/100;
    const dw=sw*baseScale,dh=sh*baseScale;
    const pieceCanvas=document.createElement('canvas');
    pieceCanvas.width=Math.max(1,Math.round(cw));
    pieceCanvas.height=Math.max(1,Math.round(ch));
    const pieceCtx=pieceCanvas.getContext('2d');
    pieceCtx.translate(pieceCanvas.width/2+transform.offsetX*cw/100,pieceCanvas.height/2+transform.offsetY*ch/100);
    pieceCtx.rotate(transform.rotation*Math.PI/180);
    pieceCtx.drawImage(source,-dw/2,-dh/2,dw,dh);
    if(item.photoQuality?.strength)enhancePhotoQuality(pieceCtx);
    applyPhotoAdjustments(pieceCtx,item.photoAdjustments||createDefaultPhotoAdjustments());
    targetCtx.drawImage(pieceCanvas,Math.round(x),Math.round(y),Math.round(cw),Math.round(ch));
    targetCtx.restore();
    state.collage.bounds[i]={x:Math.round(x),y:Math.round(y),width:Math.round(cw),height:Math.round(ch)};
    const angle=transform.rotation*Math.PI/180;
    const rotatedWidth=Math.abs(dw*Math.cos(angle))+Math.abs(dh*Math.sin(angle));
    const rotatedHeight=Math.abs(dw*Math.sin(angle))+Math.abs(dh*Math.cos(angle));
    const visibleCenterX=x+cw/2+transform.offsetX*cw/100;
    const visibleCenterY=y+ch/2+transform.offsetY*ch/100;
    state.collage.visibleBounds[i]={
      x:visibleCenterX-rotatedWidth/2,
      y:visibleCenterY-rotatedHeight/2,
      width:rotatedWidth,
      height:rotatedHeight
    };
  });
  if(state.collage.lineStyle&&state.collage.lineStyle!=='none') {
    const xs=new Set(),ys=new Set();
    layouts.forEach(rect=>{
      [rect.x,rect.x+rect.w].forEach(value=>{
        if(value>0.001&&value<0.999)xs.add(value);
      });
      [rect.y,rect.y+rect.h].forEach(value=>{
        if(value>0.001&&value<0.999)ys.add(value);
      });
    });
    targetCtx.save();
    targetCtx.strokeStyle=state.collage.lineColor;
    targetCtx.lineWidth=state.collage.lineWidth*scale;
    targetCtx.setLineDash(state.collage.lineStyle==='dashed'?[10*scale,7*scale]:state.collage.lineStyle==='dotted'?[2*scale,5*scale]:[]);
    xs.forEach(value=>{
      const x=Math.round(value*w);
      targetCtx.beginPath();targetCtx.moveTo(x,0);targetCtx.lineTo(x,h);targetCtx.stroke();
    });
    ys.forEach(value=>{
      const y=Math.round(value*h);
      targetCtx.beginPath();targetCtx.moveTo(0,y);targetCtx.lineTo(w,y);targetCtx.stroke();
    });
    targetCtx.restore();
  }
}
// Общая функция компоновки изображения и водяных знаков.
// Предпросмотр использует уменьшенный холст, а экспорт передаёт нужный scale.
function renderTo(targetCtx, image, s, maxWidth, maxHeight, exportScale=1) {
  if(state.collage.enabled&&state.images.length>=2) {
    renderCollage(targetCtx,maxWidth,maxHeight,exportScale);
    drawWatermark(targetCtx,targetCtx.canvas.width,targetCtx.canvas.height,s);
    return;
  }
  const sourceWidth=image.naturalWidth||image.width, sourceHeight=image.naturalHeight||image.height;
  const previewScale=maxWidth>0&&maxHeight>0?Math.min(1,maxWidth/sourceWidth,maxHeight/sourceHeight):1;
  const scale=exportScale>1?exportScale:previewScale;
  const w=Math.max(1,Math.round(sourceWidth*scale)),h=Math.max(1,Math.round(sourceHeight*scale));
  targetCtx.canvas.width=w; targetCtx.canvas.height=h;
  targetCtx.clearRect(0,0,w,h); targetCtx.drawImage(image,0,0,w,h);
  const item=state.images.find(photo=>photo.img===image);
  const quality=item?.photoQuality||state.photoQuality;
  const adjustments=item?.photoAdjustments||state.photoAdjustments;
  if(quality.strength)enhancePhotoQuality(targetCtx);
  applyPhotoAdjustments(targetCtx,adjustments);
  drawWatermark(targetCtx,w,h,s);
}
// Обновляет холст предпросмотра для текущего изображения.
function renderPreview() {
  const item=state.images[state.current]; if(!item) return;
  const stage=$('canvasStage'),pixelRatio=Math.min(window.devicePixelRatio||1,1.25);
  const maxPreviewWidth=900,maxPreviewHeight=600;
  const width=Math.min((stage.clientWidth-30)*pixelRatio,maxPreviewWidth);
  const height=Math.min((stage.clientHeight-30)*pixelRatio,maxPreviewHeight);
  renderTo(ctx,item.img,settings(),width,height);
  const highlightedTarget=state.canvasDrag?state.canvasDrag.target:state.hoveredPositionTarget;
  const highlightedBounds=highlightedTarget&&state.previewBounds&&state.previewBounds[highlightedTarget];
  if(highlightedBounds&&highlightedBounds.width&&highlightedBounds.height) {
    ctx.save();
    ctx.strokeStyle='#70b4ff';
    ctx.lineWidth=Math.max(1,canvas.width*.002);
    ctx.setLineDash([Math.max(3,canvas.width*.006),Math.max(2,canvas.width*.004)]);
    ctx.strokeRect(highlightedBounds.x-4,highlightedBounds.y-4,highlightedBounds.width+8,highlightedBounds.height+8);
    ctx.restore();
  }
  if(state.dragGuides && (!state.collage.enabled || state.collage.guides)) {
    ctx.save();
    ctx.strokeStyle='#4bd5ff';
    ctx.lineWidth=Math.max(1,canvas.width*.002);
    ctx.shadowColor='#142c47';
    ctx.shadowBlur=Math.max(3,canvas.width*.012);
    ctx.beginPath();
    if(state.dragGuides.vertical!==null) {
      ctx.moveTo(state.dragGuides.vertical,0);
      ctx.lineTo(state.dragGuides.vertical,canvas.height);
    }
    if(state.dragGuides.horizontal!==null) {
      ctx.moveTo(0,state.dragGuides.horizontal);
      ctx.lineTo(canvas.width,state.dragGuides.horizontal);
    }
    ctx.stroke();
    ctx.restore();
  }
  $('currentName').textContent=item.name;
  $('imagePosition').textContent=`${state.current+1} / ${state.images.length}`;
  syncThumbnailSelection();
}
// Планирует перерисовку через requestAnimationFrame, объединяя частые события UI.
function schedulePreview() {
  if(!state.images.length)return;
  if(state.previewFrame)return;
  state.previewFrame=requestAnimationFrame(()=>{
    state.previewFrame=null;
    renderPreview();
  });
}
// Синхронизирует интерфейс с количеством изображений и текущим индексом.
function updateUI() {
  const has=state.images.length>0;
  $('dropzone').classList.toggle('hidden',has); $('previewWrap').classList.toggle('hidden',!has);
  $('imageCount').textContent=`${state.images.length} ${plural(state.images.length)}`;
  $('bottomCount').textContent=has?`(${state.images.length})`:'';
  $('downloadAllBottom').disabled=!has; $('downloadCurrent').disabled=!has;
  if($('downloadCurrentIcon'))$('downloadCurrentIcon').disabled=!has;
  $('thumbStrip').innerHTML='';
  state.images.forEach((item,i)=>{
    const wrapper=document.createElement('div');
    wrapper.className='thumb-wrap';
    wrapper.draggable=true;
    wrapper.dataset.index=String(i);
    const b=document.createElement('button');
    b.className='thumb'+(i===activePhotoIndexForPreview()?' active':'');
    b.title=`${item.name} — перетащите для изменения порядка`;
    b.draggable=false;
    const im=document.createElement('img'); im.src=item.url; im.alt=item.name; b.append(im);
    b.addEventListener('click',()=>{
      state.current=i;
      if(state.collage.enabled){state.collage.active=i;syncCollageTransformControls();loadActivePhotoAdjustments();}
      else loadActivePhotoAdjustments();
      syncThumbnailSelection();
      schedulePreview();
    });
    const remove=document.createElement('button');
    remove.type='button';
    remove.className='thumb-remove';
    remove.title='Удалить фотографию';
    remove.textContent='×';
    remove.addEventListener('click',event=>{
      event.stopPropagation();
      removePhotoAt(i);
    });
    wrapper.addEventListener('dragstart',event=>{
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData('text/plain',String(i));
    });
    wrapper.addEventListener('dragover',event=>{event.preventDefault();event.dataTransfer.dropEffect='move';});
    wrapper.addEventListener('drop',event=>{
      event.preventDefault();
      const from=+(event.dataTransfer.getData('text/plain'));
      reorderPhotos(from,i);
    });
    wrapper.append(b,remove);
    $('thumbStrip').append(wrapper);
  });
  syncCollageUI();
  syncActivePhotoSelector();
  loadActivePhotoAdjustments();
  syncThumbnailSelection();
  if(has)schedulePreview();
}
function plural(n){return n===1?'файл':(n>=2&&n<=4?'файла':'файлов')}
function activePhotoIndexForPreview() {
  return state.collage.enabled&&state.images.length>=2?state.collage.active:state.current;
}
function syncThumbnailSelection() {
  const activeIndex=activePhotoIndexForPreview();
  [...$('thumbStrip').children].forEach((wrapper,i)=>{
    const selected=i===activeIndex;
    wrapper.classList.toggle('active',selected);
    const thumb=wrapper.querySelector('.thumb');
    if(thumb)thumb.classList.toggle('active',selected);
  });
}
function syncCollageUI() {
  ensureCollageTransforms();
  const available=state.images.length>=2;
  $('collageEnabled').disabled=!available;
  if(!available)state.collage.enabled=false;
  $('collageEnabled').checked=state.collage.enabled;
  $('collageControls').hidden=!state.collage.enabled||!available;
  const select=$('collageActivePhoto');
  select.innerHTML='';
  state.images.forEach((item,index)=>{
    const option=document.createElement('option');
    option.value=String(index);option.textContent=`${index+1}. ${item.name}`;
    select.append(option);
  });
  if(state.collage.active>=state.images.length)state.collage.active=0;
  select.value=String(state.collage.active);
  select.dispatchEvent(new Event('change',{bubbles:true}));
  syncCollageTransformControls();
  $('collageTemplate').value=state.collage.template;
  $('collageTemplate').dispatchEvent(new Event('change',{bubbles:true}));
  $('collageGap').value=String(state.collage.gap);
  $('collageGapValue').textContent=`${state.collage.gap}%`;
  $('collageLineStyle').value=state.collage.lineStyle;
  $('collageLineStyle').dispatchEvent(new Event('change',{bubbles:true}));
  $('collageLineWidth').value=String(state.collage.lineWidth);
  $('collageLineWidthValue').textContent=`${state.collage.lineWidth} px`;
  $('collageLineColor').value=state.collage.lineColor;
  $('collageLineColorValue').textContent=state.collage.lineColor.toUpperCase();
  $('collageGuides').checked=state.collage.guides;
  schedulePreview();
}
function syncCollageTransformControls() {
  const transform=state.collage.items[state.collage.active]||{scale:100,rotation:0,offsetX:0,offsetY:0};
  $('collageScale').value=String(transform.scale);
  $('collageRotation').value=String(transform.rotation);
  $('collageOffsetX').value=String(transform.offsetX);
  $('collageOffsetY').value=String(transform.offsetY);
  $('collageScaleValue').textContent=`${transform.scale}%`;
  $('collageRotationValue').textContent=`${transform.rotation}°`;
  $('collageOffsetXValue').textContent=`${transform.offsetX}%`;
  $('collageOffsetYValue').textContent=`${transform.offsetY}%`;
}
function updateLabels(){
  $('fontSizeValue').textContent=$('fontSize').value+'%';
  $('textColorValue').textContent=$('textColor').value.toUpperCase();
  $('textOutlineColorValue').textContent=$('textOutlineColor').value.toUpperCase();
  $('textOutlineWidthValue').textContent=$('textOutlineWidth').value+' px';
  $('textShadowColorValue').textContent=$('textShadowColor').value.toUpperCase();
  $('textShadowBlurValue').textContent=$('textShadowBlur').value+' px';
  $('textShadowSizeValue').textContent=$('textShadowSize').value+'%';
  $('logoScaleValue').textContent=$('logoScale').value+'%';
  $('logoColorValue').textContent=$('logoColor').value.toUpperCase();
}
function refresh(){updateLabels();schedulePreview()}
document.querySelectorAll('input[type="text"],input[type="range"],input[type="color"],input[type="checkbox"],select').forEach(el=>{
  if(['fontFamily','fontSize','textColor','textOutlineEnabled','textOutlineColor','textOutlineWidth','textShadowEnabled','textShadowColor','textShadowBlur','textShadowSize'].includes(el.id))return;
  el.addEventListener('input',refresh);
});
['fontFamily','fontSize','textColor','textOutlineEnabled','textOutlineColor','textOutlineWidth','textShadowEnabled','textShadowColor','textShadowBlur','textShadowSize'].forEach(id=>$(id).addEventListener('input',()=>{
  const style=state.textStyles[state.positionTarget];
  if(!style)return;
  style.fontFamily=$('fontFamily').value;
  style.fontSize=+$('fontSize').value;
  style.textColor=$('textColor').value;
  style.outlineEnabled=$('textOutlineEnabled').checked;
  style.outlineColor=$('textOutlineColor').value;
  style.outlineWidth=+$('textOutlineWidth').value;
  style.shadowEnabled=$('textShadowEnabled').checked;
  style.shadowColor=$('textShadowColor').value;
  style.shadowBlur=+$('textShadowBlur').value;
  style.shadowSize=+$('textShadowSize').value;
  $('textOutlineEditor').hidden=!style.outlineEnabled;
  $('textShadowEditor').hidden=!style.shadowEnabled;
  refresh();
}));
$('logoScale').addEventListener('input',()=>{
  if(state.positionTarget.startsWith('extraLogoPosition')) {
    const item=state.extraLogos.find(item=>item.id===state.positionTarget);
    if(item)item.scale=+$('logoScale').value;
  }
});
$('logoColor').addEventListener('input',()=>{
  if(state.positionTarget.startsWith('extraLogoPosition')) {
    const item=state.extraLogos.find(item=>item.id===state.positionTarget);
    if(item)item.color=$('logoColor').value;
  }
});
function updateTargetEditor(){
  const target=state.positionTarget;
  const isTextTarget=target==='titlePosition'||target==='authorsPosition'||target.startsWith('extraTextPosition');
  const isLogoTarget=target==='logoPosition'||target.startsWith('extraLogoPosition');
  $('textAdvancedSettings').hidden=!isTextTarget;
  $('textStyleEditor').hidden=!isTextTarget;
  $('logoEditor').hidden=!isTextTarget&&isLogoTarget&&!target.startsWith('extraLogoPosition')?false:true;
  if(target==='logoPosition')$('logoEditor').hidden=false;
  else if(target.startsWith('extraLogoPosition'))$('logoEditor').hidden=true;
  $('logoAdvancedSettings').hidden=!isLogoTarget;
  const style=state.textStyles[target];
  if(style) {
    $('fontFamily').value=style.fontFamily;
    $('fontFamily').dispatchEvent(new Event('change',{bubbles:true}));
    $('fontSize').value=style.fontSize;
    $('textColor').value=style.textColor;
    $('textOutlineEnabled').checked=style.outlineEnabled;
    $('textOutlineColor').value=style.outlineColor;
    $('textOutlineWidth').value=style.outlineWidth;
    $('textShadowEnabled').checked=style.shadowEnabled;
    $('textShadowColor').value=style.shadowColor;
    $('textShadowBlur').value=style.shadowBlur;
    $('textShadowSize').value=style.shadowSize;
    $('textOutlineEditor').hidden=!style.outlineEnabled;
    $('textShadowEditor').hidden=!style.shadowEnabled;
  }
  if(target.startsWith('extraLogoPosition')) {
    const item=state.extraLogos.find(item=>item.id===target);
    if(item) {
      $('logoScale').value=item.scale;
      $('logoColor').value=item.color;
      $('logoColorEditor').hidden=false;
    }
  }
  renderLayers();
  updateLogoScaleRange();
  updateLabels();
}
function isBannerLogo(path) {
  return /(?:^|\/)WeazelNewsWatermark-4\.png$/i.test(path||'');
}
function updateLogoScaleRange() {
  const slider=$('logoScale');
  if(!slider)return;
  const banner=!state.positionTarget?.startsWith('extra')&&isBannerLogo($('watermarkLogo').value);
  slider.min=banner?'10':'50';
  slider.max=banner?'300':'200';
  slider.step=banner?'5':'5';
  if(banner) {
    const size=+$('logoScale').value;
    if(!Number.isFinite(size)||size<10)slider.value='10';
  } else if(+$('logoScale').value>200) {
    slider.value='200';
  }
  updateLabels();
}
function updateLogoColorEditor(){
  $('logoColorEditor').hidden=$('watermarkLogo').value!==tintableWatermarkPath;
}
// Снимок редактора сохраняет состояние элементов управления и служит основой отмены/повтора.
function createEditorSnapshot() {
  const controls=Array.from(document.querySelectorAll('input,select'))
    .filter(element=>element.id&&element.type!=='file'&&element.id!=='positionTarget'&&!textStyleControlIds.has(element.id))
    .map(element=>({id:element.id,value:element.value,checked:element.type==='checkbox'?element.checked:null}));
  return JSON.stringify({
    controls,
    titlePosition:state.titlePosition,
    authorsPosition:state.authorsPosition,
    logoPosition:state.logoPosition,
    precisePositionEnabled:state.precisePositionEnabled,
    finePositions:state.finePositions,
    textStyles:state.textStyles,
    photoAdjustments:state.photoAdjustments,
    photoQuality:state.photoQuality,
    imagePhotoSettings:state.images.map(item=>({photoAdjustments:item.photoAdjustments?{...item.photoAdjustments}:null,photoQuality:item.photoQuality?{...item.photoQuality}:null})),
    collage:state.collage?{enabled:state.collage.enabled,template:state.collage.template,active:state.collage.active,items:state.collage.items.map(item=>({...item})),gap:state.collage.gap,lineStyle:state.collage.lineStyle,lineWidth:state.collage.lineWidth,lineColor:state.collage.lineColor,guides:state.collage.guides}:null,
    vignetteSmooth:state.vignetteSmooth,
    allowOverflow:state.allowOverflow,
    layerOrder:state.layerOrder,
    lastBuiltInWatermarkPath:state.lastBuiltInWatermarkPath
  });
}
function updateHistoryButtons() {
  $('undoEdit').disabled=!editorUndoStack.length;
  $('redoEdit').disabled=!editorRedoStack.length;
}
function initializeEditorHistory() {
  lastEditorSnapshot=createEditorSnapshot();
  updateHistoryButtons();
}
function commitEditorHistory() {
  clearTimeout(editorHistoryTimer);
  editorHistoryTimer=null;
  if(restoringEditorSnapshot||!lastEditorSnapshot)return;
  const current=createEditorSnapshot();
  if(current===lastEditorSnapshot)return;
  editorUndoStack.push(lastEditorSnapshot);
  if(editorUndoStack.length>100)editorUndoStack.shift();
  editorRedoStack=[];
  lastEditorSnapshot=current;
  updateHistoryButtons();
}
function scheduleEditorHistory() {
  if(restoringEditorSnapshot||!lastEditorSnapshot)return;
  clearTimeout(editorHistoryTimer);
  editorHistoryTimer=setTimeout(commitEditorHistory,300);
}
function restoreEditorSnapshot(snapshot) {
  const saved=JSON.parse(snapshot);
  restoringEditorSnapshot=true;
  try {
    state.titlePosition=saved.titlePosition;
    state.authorsPosition=saved.authorsPosition;
    state.logoPosition=saved.logoPosition;
    state.precisePositionEnabled=saved.precisePositionEnabled;
    state.finePositions=saved.finePositions;
    state.textStyles=saved.textStyles;
    state.photoAdjustments=saved.photoAdjustments;
    state.photoQuality=saved.photoQuality;
    if(Array.isArray(saved.imagePhotoSettings)) {
      saved.imagePhotoSettings.forEach((settings,index)=>{
        const item=state.images[index];
        if(!item)return;
        if(settings.photoAdjustments)item.photoAdjustments={...settings.photoAdjustments};
        if(settings.photoQuality)item.photoQuality={...settings.photoQuality};
      });
    }
    if(saved.collage) {
      state.collage.enabled=saved.collage.enabled===true;
      state.collage.template=saved.collage.template||'columns-2';
      state.collage.active=saved.collage.active||0;
      state.collage.items=Array.isArray(saved.collage.items)?saved.collage.items.map(item=>({...item})):[];
      state.collage.gap=Number(saved.collage.gap)||0;
      state.collage.lineStyle=saved.collage.lineStyle||'none';
      state.collage.lineWidth=Number(saved.collage.lineWidth)||2;
      state.collage.lineColor=saved.collage.lineColor||'#ffffff';
      state.collage.guides=saved.collage.guides!==false;
    }
    state.vignetteSmooth=saved.vignetteSmooth;
    state.allowOverflow=saved.allowOverflow===true;
    if(Array.isArray(saved.layerOrder))state.layerOrder=saved.layerOrder;
    if($('allowOverflow'))$('allowOverflow').checked=state.allowOverflow;
    state.lastBuiltInWatermarkPath=saved.lastBuiltInWatermarkPath;
    for(const control of saved.controls) {
      const element=$(control.id);
      if(!element)continue;
      if(control.checked!==null)element.checked=control.checked;
      if(control.id==='watermarkLogo'&&!Array.from(element.options).some(option=>option.value===control.value)) {
        element.value=state.lastBuiltInWatermarkPath;
      } else {
        element.value=control.value;
      }
      element.dispatchEvent(new Event('input',{bubbles:true}));
      element.dispatchEvent(new Event('change',{bubbles:true}));
    }
    if(saved.controls.some(control=>control.id==='watermarkLogo')) {
      const logoControl=saved.controls.find(control=>control.id==='watermarkLogo');
      $('watermarkLogo').value=logoControl.value;
      loadWatermark($('watermarkLogo').value);
      updateLogoColorEditor();
      updateLogoScaleRange();
    }
    state.photoAdjustments=saved.photoAdjustments;
    updateTargetEditor();
    updateLogoColorEditor();
    updatePositionGrid();
    updateVignettePositionGrid(state.photoAdjustments.vignettePosition);
    document.querySelectorAll('#photoPresets button').forEach(button=>button.classList.remove('active'));
    syncPhotoAdjustments();
    syncPhotoQuality();
    syncCollageUI();
    syncActivePhotoSelector();
    loadActivePhotoAdjustments();
    refresh();
  } finally {
    restoringEditorSnapshot=false;
  }
}
function undoEditorChange() {
  if(state.canvasDrag)stopCanvasDrag();
  commitEditorHistory();
  if(!editorUndoStack.length)return;
  editorRedoStack.push(createEditorSnapshot());
  restoreEditorSnapshot(editorUndoStack.pop());
  lastEditorSnapshot=createEditorSnapshot();
  updateHistoryButtons();
  scheduleWatermarkPreferenceSave();
}
function redoEditorChange() {
  if(state.canvasDrag)stopCanvasDrag();
  commitEditorHistory();
  if(!editorRedoStack.length)return;
  editorUndoStack.push(createEditorSnapshot());
  restoreEditorSnapshot(editorRedoStack.pop());
  lastEditorSnapshot=createEditorSnapshot();
  updateHistoryButtons();
  scheduleWatermarkPreferenceSave();
}
function isTextEditingTarget(target) {
  return target.isContentEditable||target instanceof HTMLTextAreaElement||
    (target instanceof HTMLInputElement&&['text','search','url','email','password'].includes(target.type));
}
document.addEventListener('input',event=>{
  const control=event.target;
  if(!(control instanceof HTMLInputElement||control instanceof HTMLSelectElement)||control.type==='file')return;
  if(control.id!=='positionTarget')scheduleEditorHistory();
  if(watermarkPreferenceControlIds.has(control.id))scheduleWatermarkPreferenceSave();
});
document.addEventListener('change',event=>{
  const control=event.target;
  if(!(control instanceof HTMLInputElement||control instanceof HTMLSelectElement)||control.type==='file')return;
  if(control.id!=='positionTarget')scheduleEditorHistory();
  if(watermarkPreferenceControlIds.has(control.id))scheduleWatermarkPreferenceSave();
});
document.addEventListener('keydown',event=>{
  if(!(event.ctrlKey||event.metaKey)||event.altKey||isTextEditingTarget(event.target))return;
  const key=event.code==='KeyZ'?'z':event.code==='KeyY'?'y':event.key.toLowerCase();
  if(key==='z') {
    event.preventDefault();
    if(event.shiftKey)redoEditorChange();
    else undoEditorChange();
  } else if(key==='y') {
    event.preventDefault();
    redoEditorChange();
  }
});
$('undoEdit').addEventListener('click',undoEditorChange);
$('redoEdit').addEventListener('click',redoEditorChange);
function setupCustomSelects() {
  const wrappers=[];
  document.querySelectorAll('select').forEach(select=>{
    if(select.id==='positionTarget')return;
    const wrapper=document.createElement('div');
    wrapper.className='custom-select';
    select.parentNode.insertBefore(wrapper,select);
    wrapper.append(select);
    select.hidden=true;
    select.tabIndex=-1;
    select.setAttribute('aria-hidden','true');

    const label=document.querySelector(`label[for="${select.id}"]`);
    const trigger=document.createElement('button');
    trigger.type='button';
    trigger.id=`${select.id}Trigger`;
    trigger.className='custom-select-trigger';
    trigger.setAttribute('aria-haspopup','listbox');
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-label',label?label.textContent.trim():select.id);
    const value=document.createElement('span');
    value.className='custom-select-value';
    const arrow=document.createElement('span');
    arrow.className='custom-select-arrow';
    arrow.setAttribute('aria-hidden','true');
    trigger.append(value,arrow);
    wrapper.append(trigger);
    if(label) label.htmlFor=trigger.id;

    const menu=document.createElement('div');
    menu.id=`${select.id}Options`;
    menu.className='custom-select-menu';
    menu.setAttribute('role','listbox');
    menu.setAttribute('aria-label',label?label.textContent.trim():select.id);
    trigger.setAttribute('aria-controls',menu.id);
    wrapper.append(menu);

    Array.from(select.options).forEach(option=>{
      const item=document.createElement('button');
      item.type='button';
      item.className='custom-select-option';
      item.setAttribute('role','option');
      item.setAttribute('aria-selected',String(option.selected));
      item.tabIndex=-1;
      item.dataset.value=option.value;
      item.textContent=option.textContent;
      menu.append(item);
      item.addEventListener('click',()=>{
        select.value=option.value;
        select.dispatchEvent(new Event('input',{bubbles:true}));
        select.dispatchEvent(new Event('change',{bubbles:true}));
        trigger.focus();
        setOpen(false);
      });
    });

    function updateValue() {
      value.textContent=select.selectedOptions[0].textContent;
      menu.querySelectorAll('[role="option"]').forEach(option=>{
        option.setAttribute('aria-selected',String(option.dataset.value===select.value));
      });
    }
    function focusSelectedOption() {
      const options=[...menu.querySelectorAll('[role="option"]')];
      const selected=options.find(option=>option.dataset.value===select.value);
      const option=selected||options[0];
      if(option) option.focus();
    }
    function setOpen(open,focusOption) {
      wrapper.classList.toggle('open',open);
      trigger.setAttribute('aria-expanded',String(open));
      if(open&&focusOption) focusSelectedOption();
    }
    trigger.addEventListener('click',()=>setOpen(!wrapper.classList.contains('open'),false));
    trigger.addEventListener('keydown',event=>{
      if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Enter'||event.key===' ') {
        event.preventDefault();
        setOpen(!wrapper.classList.contains('open')||event.key.startsWith('Arrow'),true);
      } else if(event.key==='Escape') {
        setOpen(false);
      }
    });
    menu.addEventListener('keydown',event=>{
      const options=[...menu.querySelectorAll('[role="option"]')];
      const currentIndex=options.indexOf(event.target);
      let nextIndex=currentIndex;
      if(event.key==='ArrowDown') nextIndex=Math.min(currentIndex+1,options.length-1);
      else if(event.key==='ArrowUp') nextIndex=Math.max(currentIndex-1,0);
      else if(event.key==='Home') nextIndex=0;
      else if(event.key==='End') nextIndex=options.length-1;
      else if(event.key==='Escape') {
        event.preventDefault();
        setOpen(false);
        trigger.focus();
        return;
      } else if(event.key==='Tab') {
        setOpen(false);
        return;
      } else return;
      event.preventDefault();
      options[nextIndex]?.focus();
    });
    wrapper.addEventListener('focusout',event=>{
      if(!wrapper.contains(event.relatedTarget)) setOpen(false);
    });
    select.addEventListener('input',updateValue);
    select.addEventListener('change',updateValue);
    updateValue();
    wrappers.push({wrapper,setOpen});
  });
  document.addEventListener('click',event=>{
    wrappers.forEach(({wrapper,setOpen})=>{
      if(!wrapper.contains(event.target)) setOpen(false);
    });
  });
}
function updatePositionGrid() {
  const fine=state.precisePositionEnabled?state.finePositions[state.positionTarget]:null;
  const selectedPosition=fine?positionFromFineCoordinates(fine):state[state.positionTarget];
  $('positionGrid').querySelectorAll('button[data-position]').forEach(button=>{
    const selected=button.dataset.position===selectedPosition;
    button.classList.toggle('selected',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
}
function canvasPositionTargetAt(event) {
  const bounds=state.previewBounds;
  const rect=canvas.getBoundingClientRect();
  if(!bounds||!rect.width||!rect.height)return null;
  const x=(event.clientX-rect.left)*canvas.width/rect.width;
  const y=(event.clientY-rect.top)*canvas.height/rect.height;
  const hitPadding=Math.max(8,canvas.width*.006);
  for(const target of ['authorsPosition','titlePosition','logoPosition',...state.extraTexts.map(item=>item.id),...state.extraLogos.map(item=>item.id)]) {
    const box=bounds[target];
    if(box&&box.width&&box.height&&x>=box.x-hitPadding&&x<=box.x+box.width+hitPadding&&
      y>=box.y-hitPadding&&y<=box.y+box.height+hitPadding)return target;
  }
  return null;
}
function setCanvasPositionTarget(target) {
  $('positionTarget').value=target;
  $('positionTarget').dispatchEvent(new Event('input',{bubbles:true}));
  $('positionTarget').dispatchEvent(new Event('change',{bubbles:true}));
}
function snapPositionAxis(position,size,minimum,maximum,candidates,tolerance) {
  const offsets=[0,size/2,size];
  let best=null;
  for(const candidate of candidates) {
    for(const offset of offsets) {
      const snapped=candidate-offset;
      if(snapped<minimum||snapped>maximum)continue;
      const distance=Math.abs(snapped-position);
      if(distance<=tolerance&&(!best||distance<best.distance))best={position:snapped,guide:candidate,distance};
    }
  }
  return best;
}
canvas.addEventListener('pointermove',event=>{
  if(state.canvasDrag)return;
  const target=canvasPositionTargetAt(event);
  if(target===state.hoveredPositionTarget)return;
  state.hoveredPositionTarget=target;
  canvas.style.cursor=target?'grab':'default';
  schedulePreview();
});
canvas.addEventListener('pointerdown',event=>{
  if(event.button!==0)return;
  const target=canvasPositionTargetAt(event);
  if(state.collage.enabled) {
    const rect=canvas.getBoundingClientRect();
    const x=(event.clientX-rect.left)*canvas.width/rect.width;
    const y=(event.clientY-rect.top)*canvas.height/rect.height;
    const photoHit=Object.values(state.collage.bounds||{}).some(box=>x>=box.x&&x<=box.x+box.width&&y>=box.y&&y<=box.y+box.height);
    if(photoHit&&!target)return;
  }
  if(!target)return;
  event.preventDefault();
  const box=state.previewBounds[target];
  const rect=canvas.getBoundingClientRect();
  const pointerX=(event.clientX-rect.left)*canvas.width/rect.width;
  const pointerY=(event.clientY-rect.top)*canvas.height/rect.height;
  state.positionTarget=target;
  state.precisePositionEnabled=true;
  $('precisePosition').checked=true;
  if(!state.finePositions[target]) {
    const padX=Math.max(8,canvas.width*.04),padY=Math.max(8,canvas.height*.04);
    state.finePositions[target]=finePositionForBounds(box.x,box.y,box.width,box.height,padX,padY,canvas.width,canvas.height);
  }
  updatePositionGrid();
  state.hoveredPositionTarget=target;
  state.canvasDrag={
    target,
    grabOffsetX:(pointerX-box.x)/box.width,
    grabOffsetY:(pointerY-box.y)/box.height
  };
  canvas.style.cursor='grabbing';
});
document.addEventListener('pointermove',event=>{
  const drag=state.canvasDrag;
  if(!drag)return;
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const box=state.previewBounds&&state.previewBounds[drag.target];
  if(!box)return;
  const pointerX=(event.clientX-rect.left)*canvas.width/rect.width;
  const pointerY=(event.clientY-rect.top)*canvas.height/rect.height;
  const padX=Math.max(8,canvas.width*.04),padY=Math.max(8,canvas.height*.04);
  const minX=state.allowOverflow?-box.width*.9:padX;
  const maxX=state.allowOverflow?canvas.width-box.width*.1:padX+Math.max(1,canvas.width-2*padX-box.width);
  const minY=state.allowOverflow?-box.height*.9:padY;
  const maxY=state.allowOverflow?canvas.height-box.height*.1:padY+Math.max(1,canvas.height-2*padY-box.height);
  const travelX=Math.max(1,maxX-minX);
  const travelY=Math.max(1,maxY-minY);
  const position=state.finePositions[drag.target];
  const nextX=clamp(Math.round(pointerX-drag.grabOffsetX*box.width),minX,maxX);
  const nextY=clamp(Math.round(pointerY-drag.grabOffsetY*box.height),minY,maxY);
  const otherBoxes=Object.entries(state.previewBounds||{})
    .filter(([target,other])=>target!==drag.target&&other.width&&other.height)
    .map(([,other])=>other);
  const verticalCandidates=[padX,canvas.width/2,canvas.width-padX];
  const horizontalCandidates=[padY,canvas.height/2,canvas.height-padY];
  otherBoxes.forEach(other=>{
    verticalCandidates.push(other.x,other.x+other.width/2,other.x+other.width);
    horizontalCandidates.push(other.y,other.y+other.height/2,other.y+other.height);
  });
  const tolerance=2*canvas.width/rect.width;
  const verticalSnap=snapPositionAxis(nextX,box.width,minX,maxX,verticalCandidates,tolerance);
  const horizontalSnap=snapPositionAxis(nextY,box.height,minY,maxY,horizontalCandidates,tolerance);
  const snappedX=verticalSnap?verticalSnap.position:nextX;
  const snappedY=horizontalSnap?horizontalSnap.position:nextY;
  position.x=clamp((snappedX-minX)/travelX*100,0,100);
  position.y=clamp((snappedY-minY)/travelY*100,0,100);
  state.dragGuides={
    vertical:verticalSnap?verticalSnap.guide:null,
    horizontal:horizontalSnap?horizontalSnap.guide:null
  };
  state.previewBounds[drag.target]={...box,x:snappedX,y:snappedY};
  state[drag.target]=positionFromFineCoordinates(position);
  updatePositionGrid();
  schedulePreview();
});
function stopCanvasDrag() {
  if(!state.canvasDrag)return;
  const target=state.canvasDrag.target;
  state.canvasDrag=null;
  state.dragGuides=null;
  setCanvasPositionTarget(target);
  canvas.style.cursor=state.hoveredPositionTarget?'grab':'default';
  schedulePreview();
  scheduleEditorHistory();
  scheduleWatermarkPreferenceSave();
}
document.addEventListener('pointerup',stopCanvasDrag);
document.addEventListener('pointercancel',stopCanvasDrag);
canvas.addEventListener('pointermove',event=>{
  if(!state.collage.enabled||state.collage.drag)return;
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const x=(event.clientX-rect.left)*canvas.width/rect.width;
  const y=(event.clientY-rect.top)*canvas.height/rect.height;
  let hit=null;
  for(const [index,box] of Object.entries(state.collage.bounds||{})) {
    if(x>=box.x&&x<=box.x+box.width&&y>=box.y&&y<=box.y+box.height)hit=+index;
  }
  canvas.style.cursor=hit!==null?'grab':'default';
});
canvas.addEventListener('pointerdown',event=>{
  if(!state.collage.enabled||event.button!==0)return;
  if(canvasPositionTargetAt(event))return;
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const x=(event.clientX-rect.left)*canvas.width/rect.width;
  const y=(event.clientY-rect.top)*canvas.height/rect.height;
  let hit=null;
  for(const [index,box] of Object.entries(state.collage.bounds||{})) {
    if(x>=box.x&&x<=box.x+box.width&&y>=box.y&&y<=box.y+box.height)hit=+index;
  }
  if(hit===null)return;
  event.preventDefault();
  state.collage.active=hit;
  $('collageActivePhoto').value=String(hit);
  syncCollageTransformControls();
  loadActivePhotoAdjustments();
  syncThumbnailSelection();
  state.collage.drag={pointerId:event.pointerId,startX:x,startY:y};
  canvas.style.cursor='grabbing';
});
document.addEventListener('pointermove',event=>{
  const drag=state.collage.drag;
  if(!drag||drag.pointerId!==event.pointerId)return;
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const box=state.collage.bounds[state.collage.active];
  if(!box)return;
  const x=(event.clientX-rect.left)*canvas.width/rect.width;
  const y=(event.clientY-rect.top)*canvas.height/rect.height;
  const transform=state.collage.items[state.collage.active];
  let offsetX=clamp(transform.offsetX+(x-drag.startX)/box.width*100,-50,50);
  let offsetY=clamp(transform.offsetY+(y-drag.startY)/box.height*100,-50,50);

  const source=state.images[state.collage.active].img;
  const sw=source.naturalWidth||source.width,sh=source.naturalHeight||source.height;
  const baseScale=Math.max(box.width/sw,box.height/sh)*(transform.scale||100)/100;
  const dw=sw*baseScale,dh=sh*baseScale;
  const angle=(transform.rotation||0)*Math.PI/180;
  const photoWidth=Math.abs(dw*Math.cos(angle))+Math.abs(dh*Math.sin(angle));
  const photoHeight=Math.abs(dw*Math.sin(angle))+Math.abs(dh*Math.cos(angle));
  const centerX=box.x+box.width/2+offsetX*box.width/100;
  const centerY=box.y+box.height/2+offsetY*box.height/100;
  const verticalCandidates=[0,canvas.width/2,canvas.width];
  const horizontalCandidates=[0,canvas.height/2,canvas.height];

  Object.entries(state.collage.visibleBounds||{}).forEach(([index,frame])=>{
    if(+index===state.collage.active)return;
    verticalCandidates.push(frame.x,frame.x+frame.width/2,frame.x+frame.width);
    horizontalCandidates.push(frame.y,frame.y+frame.height/2,frame.y+frame.height);
  });
  Object.entries(state.collage.bounds||{}).forEach(([index,frame])=>{
    if(+index===state.collage.active)return;
    verticalCandidates.push(frame.x,frame.x+frame.width);
    horizontalCandidates.push(frame.y,frame.y+frame.height);
  });
  Object.values(state.previewBounds||{}).forEach(watermark=>{
    if(!watermark.width||!watermark.height)return;
    verticalCandidates.push(watermark.x,watermark.x+watermark.width/2,watermark.x+watermark.width);
    horizontalCandidates.push(watermark.y,watermark.y+watermark.height/2,watermark.y+watermark.height);
  });

  const tolerance=Math.max(6,canvas.width*.008);
  let verticalGuide=null,horizontalGuide=null;
  let bestVertical=Infinity,bestHorizontal=Infinity;
  const photoVerticalOffsets=[-photoWidth/2,0,photoWidth/2];
  const photoHorizontalOffsets=[-photoHeight/2,0,photoHeight/2];
  verticalCandidates.forEach(candidate=>{
    photoVerticalOffsets.forEach(photoOffset=>{
      const distance=Math.abs((centerX+photoOffset)-candidate);
      if(distance<tolerance&&distance<bestVertical){bestVertical=distance;verticalGuide=candidate;}
    });
  });
  horizontalCandidates.forEach(candidate=>{
    photoHorizontalOffsets.forEach(photoOffset=>{
      const distance=Math.abs((centerY+photoOffset)-candidate);
      if(distance<tolerance&&distance<bestHorizontal){bestHorizontal=distance;horizontalGuide=candidate;}
    });
  });

  transform.offsetX=offsetX;
  transform.offsetY=offsetY;
  drag.startX=x;drag.startY=y;
  state.dragGuides={vertical:verticalGuide,horizontal:horizontalGuide};
  syncCollageTransformControls();
  schedulePreview();
});
function stopCollageDrag(event) {
  if(!state.collage.drag)return;
  if(event&&event.pointerId!==undefined&&event.pointerId!==state.collage.drag.pointerId)return;
  state.collage.drag=null;
  state.dragGuides=null;
  canvas.style.cursor='default';
  scheduleEditorHistory();
}
document.addEventListener('pointerup',stopCollageDrag);
document.addEventListener('pointercancel',stopCollageDrag);
canvas.addEventListener('pointerleave',()=>{
  if(state.canvasDrag)return;
  if(state.hoveredPositionTarget) {
    state.hoveredPositionTarget=null;
    canvas.style.cursor='default';
    schedulePreview();
  }
});
// Пересчитывает точные процентные координаты в именованную позицию слоя.
function positionFromFineCoordinates(position) {
  const horizontal=position.x<33.3?'left':(position.x>66.7?'right':'center');
  const vertical=position.y<33.3?'top':(position.y>66.7?'bottom':'middle');
  return `${vertical}-${horizontal}`;
}
function finePositionForAnchor(position) {
  const {vertical,horizontal}=positionParts(position);
  return {
    x:horizontal==='left'?0:(horizontal==='right'?100:50),
    y:vertical==='top'?0:(vertical==='bottom'?100:50)
  };
}
function positionDirection(button) {
  const {vertical,horizontal}=positionParts(button.dataset.position);
  return {
    x:horizontal==='left'?-1:(horizontal==='right'?1:0),
    y:vertical==='top'?-1:(vertical==='bottom'?1:0)
  };
}
function moveFinePosition(button,amount) {
  const target=state.positionTarget;
  const direction=positionDirection(button);
  const position=state.finePositions[target]||finePositionForAnchor(state[target]);
  const previousX=position.x,previousY=position.y;
  if(direction.x===0&&direction.y===0) {
    position.x=50;
    position.y=50;
  } else {
    position.x=clamp(position.x+direction.x*amount,0,100);
    position.y=clamp(position.y+direction.y*amount,0,100);
  }
  if(position.x===previousX&&position.y===previousY)return false;
  state.finePositions[target]=position;
  state[target]=positionFromFineCoordinates(position);
  updatePositionGrid();
  schedulePreview();
  scheduleEditorHistory();
  scheduleWatermarkPreferenceSave();
  return true;
}
function stopPositionHold() {
  if(state.positionHoldFrame)cancelAnimationFrame(state.positionHoldFrame);
  state.positionHoldFrame=null;
  state.positionHoldButton=null;
  state.positionHoldPointerId=null;
  state.positionHoldTarget=null;
}
function animatePositionHold(now) {
  if(!state.positionHoldButton)return;
  const elapsed=Math.min((now-state.positionHoldLastTime)/1000,.05);
  state.positionHoldLastTime=now;
  state.positionTarget=state.positionHoldTarget;
  if(!moveFinePosition(state.positionHoldButton,12*elapsed)) {
    stopPositionHold();
    return;
  }
  state.positionHoldFrame=requestAnimationFrame(animatePositionHold);
}
$('positionTarget').addEventListener('change',event=>{
  stopPositionHold();
  state.positionTarget=event.target.value;
  updateTargetEditor();
  if(state.precisePositionEnabled)refresh();
  updatePositionGrid();
  openAdvancedSettings();
});
$('positionGrid').addEventListener('click',event=>{
  const button=event.target.closest('button[data-position]');
  if(!button)return;
  if(event.detail>0&&performance.now()<state.suppressPositionClickUntil) {
    state.suppressPositionClickUntil=0;
    return;
  }
  const target=state.positionTarget;
  if(state.precisePositionEnabled) {
    moveFinePosition(button,.1);
  } else {
    if(state[target]===button.dataset.position)return;
    state[target]=button.dataset.position;
    state.finePositions[target]=null;
  }
  updatePositionGrid();
  refresh();
  scheduleEditorHistory();
  scheduleWatermarkPreferenceSave();
});
$('positionGrid').addEventListener('pointerdown',event=>{
  const button=event.target.closest('button[data-position]');
  if(!button||!state.precisePositionEnabled||event.button!==0)return;
  const direction=positionDirection(button);
  if(direction.x===0&&direction.y===0)return;
  stopPositionHold();
  event.preventDefault();
  state.positionHoldButton=button;
  state.positionHoldPointerId=event.pointerId;
  state.positionHoldTarget=state.positionTarget;
  state.positionHoldLastTime=performance.now();
  state.suppressPositionClickUntil=performance.now()+1000;
  if(moveFinePosition(button,.1))state.positionHoldFrame=requestAnimationFrame(animatePositionHold);
  else stopPositionHold();
});
document.addEventListener('pointerup',event=>{
  if(event.pointerId===state.positionHoldPointerId)stopPositionHold();
});
document.addEventListener('pointercancel',event=>{
  if(event.pointerId===state.positionHoldPointerId)stopPositionHold();
});
window.addEventListener('blur',stopPositionHold);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)stopPositionHold();
});
$('precisePosition').addEventListener('change',event=>{
  state.precisePositionEnabled=event.target.checked;
  stopPositionHold();
  refresh();
  updatePositionGrid();
});
$('allowOverflow').addEventListener('change',event=>{
  state.allowOverflow=event.target.checked;
  refresh();
  scheduleEditorHistory();
  scheduleWatermarkPreferenceSave();
});
function activePhotoIndex() {
  if(state.collage.enabled&&state.images.length>=2)return state.collage.active;
  return state.current;
}
function ensurePhotoItemSettings(item) {
  if(!item.photoAdjustments)item.photoAdjustments=createDefaultPhotoAdjustments();
  if(!item.photoQuality)item.photoQuality={strength:0,scale:1};
  return item;
}
function activePhotoItem() {
  const item=state.images[activePhotoIndex()];
  return item?ensurePhotoItemSettings(item):null;
}
function syncActivePhotoSelector() {
  const select=$('photoActivePhoto');
  if(!select)return;
  select.innerHTML='';
  state.images.forEach((item,index)=>{
    const option=document.createElement('option');
    option.value=String(index);
    option.textContent=`${index+1}. ${item.name}`;
    select.append(option);
  });
  select.value=String(activePhotoIndex());
}
function loadActivePhotoAdjustments() {
  const item=activePhotoItem();
  if(!item)return;
  state.photoAdjustments=item.photoAdjustments;
  state.photoQuality=item.photoQuality;
  syncActivePhotoSelector();
  Object.entries(photoRangeKeys).forEach(([id,key])=>{
    $(id).value=String(state.photoAdjustments[key]||0);
  });
  $('photoGrayscale').checked=state.photoAdjustments.grayscale;
  $('vignetteRadius').value=String(state.photoAdjustments.vignetteRadius);
  $('vignetteSoftness').value=String(state.photoAdjustments.vignetteSoftness);
  $('vignetteShape').value=state.photoAdjustments.vignetteShape;
  $('photoQualityStrength').value=String(state.photoQuality.strength);
  $('photoQualityScale').value=String(state.photoQuality.scale);
  updateVignettePositionGrid(state.photoAdjustments.vignettePosition);
  updatePhotoLabels();
  syncPhotoQuality();
  schedulePreview();
}
const photoRangeKeys={
  photoExposure:'exposure',photoContrast:'contrast',photoHighlights:'highlights',
  photoShadows:'shadows',photoTemperature:'temperature',photoTint:'tint',
  photoSaturation:'saturation',photoVibrance:'vibrance',photoVignette:'vignette',
  photoSharpness:'sharpness'
};
function updatePhotoLabels(){
  Object.entries(photoRangeKeys).forEach(([id,key])=>{
    const input=$(id),value=$(id+'Value');
    if(input&&value)value.textContent=(+input.value>0?'+':'')+input.value;
  });
  $('vignetteRadiusValue').textContent=`${$('vignetteRadius').value}%`;
  $('vignetteSoftnessValue').textContent=`${$('vignetteSoftness').value}%`;
}
function syncPhotoAdjustments(){
  Object.entries(photoRangeKeys).forEach(([id,key])=>{
    state.photoAdjustments[key]=+$(id).value;
  });
  state.photoAdjustments.grayscale=$('photoGrayscale').checked;
  state.photoAdjustments.vignetteRadius=+$('vignetteRadius').value;
  state.photoAdjustments.vignetteSoftness=+$('vignetteSoftness').value;
  state.photoAdjustments.vignetteShape=$('vignetteShape').value;
  const item=activePhotoItem();
  if(item)item.photoAdjustments={...state.photoAdjustments};
  updatePhotoLabels();
  schedulePreview();
  scheduleEditorHistory();
}
Object.keys(photoRangeKeys).forEach(id=>{
  $(id).addEventListener('input',()=>{
    syncPhotoAdjustments();
  });
});
$('photoGrayscale').addEventListener('change',syncPhotoAdjustments);
['vignetteRadius','vignetteSoftness'].forEach(id=>{
  $(id).addEventListener('input',syncPhotoAdjustments);
});
$('vignetteShape').addEventListener('change',syncPhotoAdjustments);
$('vignettePositionGrid').addEventListener('click',event=>{
  const button=event.target.closest('button[data-vignette-position]');
  if(!button)return;
  if(event.detail>0&&performance.now()<state.suppressVignetteClickUntil) {
    state.suppressVignetteClickUntil=0;
    return;
  }
  if(state.vignetteSmooth) {
    moveVignetteByButton(button,.1);
  } else {
    state.photoAdjustments.vignettePosition=button.dataset.vignettePosition;
    state.photoAdjustments.vignetteOffsetX=0;
    state.photoAdjustments.vignetteOffsetY=0;
    state.vignetteSmooth=false;
    $('vignetteSmooth').checked=false;
    updateVignettePositionGrid(button.dataset.vignettePosition);
  }
  syncPhotoAdjustments();
});
function updateVignettePositionGrid(position) {
  $('vignettePositionGrid').querySelectorAll('button').forEach(item=>{
    const selected=item.dataset.vignettePosition===position;
    item.classList.toggle('selected',selected);
    item.setAttribute('aria-pressed',String(selected));
  });
}
function moveVignetteByButton(button,amount) {
  const [vertical,horizontal]=button.dataset.vignettePosition.split('-');
  const previousX=state.photoAdjustments.vignetteOffsetX;
  const previousY=state.photoAdjustments.vignetteOffsetY;
  if(horizontal==='left') {
    state.photoAdjustments.vignetteOffsetX=clamp(previousX-amount,-100,100);
  } else if(horizontal==='right') {
    state.photoAdjustments.vignetteOffsetX=clamp(previousX+amount,-100,100);
  }
  if(vertical==='top')state.photoAdjustments.vignetteOffsetY=clamp(previousY-amount,-100,100);
  if(vertical==='bottom')state.photoAdjustments.vignetteOffsetY=clamp(previousY+amount,-100,100);
  if(vertical==='middle'&&horizontal==='center') {
    state.photoAdjustments.vignetteOffsetX=0;
    state.photoAdjustments.vignetteOffsetY=0;
  }
  const changed=state.photoAdjustments.vignetteOffsetX!==previousX||state.photoAdjustments.vignetteOffsetY!==previousY;
  if(changed)syncPhotoAdjustments();
  return changed;
}
function stopVignetteHold() {
  if(state.vignetteHoldFrame)cancelAnimationFrame(state.vignetteHoldFrame);
  state.vignetteHoldFrame=null;
  state.vignetteHoldButton=null;
  state.vignetteHoldPointerId=null;
}
function animateVignetteHold(now) {
  if(!state.vignetteHoldButton)return;
  const elapsed=Math.min((now-state.vignetteHoldLastTime)/1000,.05);
  state.vignetteHoldLastTime=now;
  if(!moveVignetteByButton(state.vignetteHoldButton,12*elapsed)) {
    stopVignetteHold();
    return;
  }
  state.vignetteHoldFrame=requestAnimationFrame(animateVignetteHold);
}
$('vignettePositionGrid').addEventListener('pointerdown',event=>{
  const button=event.target.closest('button[data-vignette-position]');
  if(!button||!state.vignetteSmooth||event.button!==0)return;
  stopVignetteHold();
  event.preventDefault();
  state.vignetteHoldButton=button;
  state.vignetteHoldPointerId=event.pointerId;
  state.vignetteHoldLastTime=performance.now();
  state.suppressVignetteClickUntil=performance.now()+1000;
  if(moveVignetteByButton(button,.1))state.vignetteHoldFrame=requestAnimationFrame(animateVignetteHold);
  else stopVignetteHold();
});
document.addEventListener('pointerup',event=>{
  if(event.pointerId===state.vignetteHoldPointerId)stopVignetteHold();
});
document.addEventListener('pointercancel',event=>{
  if(event.pointerId===state.vignetteHoldPointerId)stopVignetteHold();
});
window.addEventListener('blur',stopVignetteHold);
$('vignetteSmooth').addEventListener('change',event=>{
  state.vignetteSmooth=event.target.checked;
  stopVignetteHold();
});
function syncPhotoQuality(){
 state.photoQuality.strength=+$('photoQualityStrength').value;
 state.photoQuality.scale=+$('photoQualityScale').value;
 $('photoQualityStrengthValue').textContent=`${state.photoQuality.strength}%`;
 const item=activePhotoItem();
 if(item)item.photoQuality={...state.photoQuality};
 schedulePreview();
 scheduleEditorHistory();
}
$('photoQualityStrength').addEventListener('input',syncPhotoQuality);
$('photoQualityScale').addEventListener('change',syncPhotoQuality);

const photoPresets={
  original:{exposure:0,contrast:0,highlights:0,shadows:0,temperature:0,tint:0,saturation:0,vibrance:0,vignette:0,sharpness:0,grayscale:false},
  bright:{exposure:12,contrast:8,highlights:-12,shadows:28,temperature:4,tint:0,saturation:4,vibrance:8,vignette:4,sharpness:12,grayscale:false},
  vivid:{exposure:4,contrast:18,highlights:-6,shadows:10,temperature:2,tint:-2,saturation:22,vibrance:28,vignette:10,sharpness:18,grayscale:false},
  warm:{exposure:6,contrast:8,highlights:-8,shadows:14,temperature:22,tint:5,saturation:10,vibrance:12,vignette:8,sharpness:8,grayscale:false},
  mono:{exposure:5,contrast:24,highlights:-8,shadows:16,temperature:0,tint:0,saturation:-100,vibrance:0,vignette:18,sharpness:14,grayscale:true}
};
function applyPhotoPreset(presetName){
  const preset=photoPresets[presetName];if(!preset)return;
  Object.entries(photoRangeKeys).forEach(([id,key])=>{
    $(id).value=preset[key];
  });
  $('photoGrayscale').checked=preset.grayscale;
  syncPhotoAdjustments();
  document.querySelectorAll('#photoPresets button').forEach(button=>{
    button.classList.toggle('active',button.dataset.preset===presetName);
  });
}
$('photoPresets').addEventListener('click',event=>{
  const button=event.target.closest('button[data-preset]');
  if(button)applyPhotoPreset(button.dataset.preset);
});
$('photoReset').addEventListener('click',()=>{
  applyPhotoPreset('original');
  $('photoQualityStrength').value=0;
  $('photoQualityScale').value=1;
  state.photoAdjustments.vignettePosition='middle-center';
  $('vignettePositionGrid').querySelectorAll('button').forEach(button=>{
    const selected=button.dataset.vignettePosition==='middle-center';
    button.classList.toggle('selected',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
  state.photoAdjustments.vignetteOffsetX=0;
  state.photoAdjustments.vignetteOffsetY=0;
  $('vignetteRadius').value=100;
  $('vignetteSoftness').value=65;
  $('vignetteShape').value='ellipse';
  syncPhotoAdjustments();
  syncPhotoQuality();
});
updatePhotoLabels();
const advancedSettings=document.querySelector('.advanced-settings');
const advancedSummary=advancedSettings.querySelector('summary');
const advancedContent=document.querySelector('.advanced-settings-content');
let advancedAnimation=null, advancedAnimationClosing=false;
function openAdvancedSettings() {
  const isOpen=advancedAnimation?!advancedAnimationClosing:advancedSettings.open;
  if(!isOpen)advancedSummary.click();
}
advancedSummary.addEventListener('click',event=>{
  event.preventDefault();
  const isOpen=advancedAnimation?!advancedAnimationClosing:advancedSettings.open;
  const shouldOpen=!isOpen;
  if(advancedAnimation) {
    const height=advancedContent.getBoundingClientRect().height;
    const opacity=getComputedStyle(advancedContent).opacity;
    advancedAnimation.cancel();
    advancedAnimation=null;
    advancedContent.style.height=`${height}px`;
    advancedContent.style.opacity=opacity;
  }
  if(shouldOpen) {
    advancedSettings.open=true;
    if(!advancedContent.style.height) {
      advancedContent.style.height='0px';
      advancedContent.style.opacity='0';
    }
  }
  advancedSummary.setAttribute('aria-expanded',String(shouldOpen));
  advancedSummary.setAttribute('aria-label',shouldOpen?'Скрыть дополнительные настройки':'Показать дополнительные настройки');
  const duration=window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:320;
  if(!duration) {
    advancedSettings.open=shouldOpen;
    advancedContent.style.height='';
    advancedContent.style.opacity='';
    return;
  }
  const startHeight=advancedContent.getBoundingClientRect().height;
  const startOpacity=getComputedStyle(advancedContent).opacity;
  const endHeight=shouldOpen?advancedContent.scrollHeight:0;
  const animation=advancedContent.animate([
    {height:`${startHeight}px`,opacity:startOpacity},
    {height:`${endHeight}px`,opacity:shouldOpen?'1':'0'}
  ],{duration,easing:'ease-in-out'});
  advancedAnimation=animation;
  advancedAnimationClosing=!shouldOpen;
  animation.onfinish=()=>{
    if(advancedAnimation!==animation)return;
    advancedAnimation=null;
    advancedSettings.open=shouldOpen;
    advancedContent.style.height='';
    advancedContent.style.opacity='';
  };
});
window.addEventListener('resize',()=>schedulePreview());
$('imageInput').addEventListener('change',e=>{addFiles(e.target.files);e.target.value=''});
// Вставка и перетаскивание передают те же валидированные изображения в общий конвейер addFiles.
document.addEventListener('paste',event=>{
  const clipboardData=event.clipboardData;
  if(!clipboardData)return;
  const files=pastedImageFiles(clipboardData);
  if(!files.length)return;
  event.preventDefault();
  addFiles(files);
});
const dz=$('dropzone');
['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('dragover')}));
['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('dragover')}));
dz.addEventListener('drop',e=>addFiles(e.dataTransfer.files));
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{if(!e.target.closest('#dropzone')){e.preventDefault();if(e.dataTransfer.files.length)addFiles(e.dataTransfer.files)}});
$('prevImage').addEventListener('click',()=>{
  if(!state.images.length)return;
  state.current=(state.current-1+state.images.length)%state.images.length;
  if(state.collage.enabled)state.collage.active=state.current;
  syncCollageTransformControls();loadActivePhotoAdjustments();syncThumbnailSelection();schedulePreview();
});
$('nextImage').addEventListener('click',()=>{
  if(!state.images.length)return;
  state.current=(state.current+1)%state.images.length;
  if(state.collage.enabled)state.collage.active=state.current;
  syncCollageTransformControls();loadActivePhotoAdjustments();syncThumbnailSelection();schedulePreview();
});
$('movePhotoPrev').addEventListener('click',()=>reorderPhotos(state.current,(state.current-1+state.images.length)%state.images.length));
$('movePhotoNext').addEventListener('click',()=>reorderPhotos(state.current,(state.current+1)%state.images.length));
$('removeCurrent').addEventListener('click',()=>{
  removePhotoAt(state.current);
});
function removePhotoAt(index) {
  if(index<0||index>=state.images.length)return;
  const item=state.images.splice(index,1)[0];
  if(item)URL.revokeObjectURL(item.url);
  state.collage.items.splice(index,1);
  if(state.current>=state.images.length)state.current=Math.max(0,state.images.length-1);
  if(state.collage.active>=state.images.length)state.collage.active=Math.max(0,state.images.length-1);
  updateUI();
  scheduleEditorHistory();
  showToast('Фотография удалена');
}
function reorderPhotos(from,to) {
  if(from===to||from<0||to<0||from>=state.images.length||to>=state.images.length)return;
  const [image]=state.images.splice(from,1);
  state.images.splice(to,0,image);
  const [transform]=state.collage.items.splice(from,1);
  state.collage.items.splice(to,0,transform||{scale:100,rotation:0,offsetX:0,offsetY:0});
  state.current=to;
  state.collage.active=to;
  syncCollageTransformControls();
  syncActivePhotoSelector();
  loadActivePhotoAdjustments();
  updateUI();
  scheduleEditorHistory();
}
$('collageEnabled').addEventListener('change',event=>{
  if(state.images.length<2){event.target.checked=false;return;}
  state.collage.enabled=event.target.checked;
  $('collageControls').hidden=!state.collage.enabled;
  syncThumbnailSelection();
  schedulePreview();scheduleEditorHistory();
});
$('collageTemplate').addEventListener('change',event=>{
  state.collage.template=event.target.value;
  schedulePreview();scheduleEditorHistory();
});
$('collageActivePhoto').addEventListener('change',event=>{
  state.collage.active=+event.target.value;
  syncCollageTransformControls();
  loadActivePhotoAdjustments();
  syncThumbnailSelection();
  schedulePreview();
});
$('photoActivePhoto').addEventListener('change',event=>{
  const index=+event.target.value;
  if(state.collage.enabled) {
    state.collage.active=index;
    $('collageActivePhoto').value=String(index);
  } else {
    state.current=index;
  }
  syncActivePhotoSelector();
  loadActivePhotoAdjustments();
  syncThumbnailSelection();
  schedulePreview();
});
[
  ['collageScale','scale','collageScaleValue','%'],
  ['collageRotation','rotation','collageRotationValue','°'],
  ['collageOffsetX','offsetX','collageOffsetXValue','%'],
  ['collageOffsetY','offsetY','collageOffsetYValue','%']
].forEach(([id,key,valueId,suffix])=>{
  $(id).addEventListener('input',event=>{
    ensureCollageTransforms();
    state.collage.items[state.collage.active][key]=+event.target.value;
    $(valueId).textContent=`${event.target.value}${suffix}`;
    schedulePreview();scheduleEditorHistory();
  });
});
$('collageResetPhoto').addEventListener('click',()=>{
  ensureCollageTransforms();
  state.collage.items[state.collage.active]={scale:100,rotation:0,offsetX:0,offsetY:0};
  syncCollageTransformControls();schedulePreview();scheduleEditorHistory();
});
$('collageResetAll').addEventListener('click',()=>{
  state.collage.items=state.images.map(()=>({scale:100,rotation:0,offsetX:0,offsetY:0}));
  state.collage.template='columns-2';
  state.collage.gap=0;
  state.collage.lineStyle='none';
  state.collage.lineWidth=2;
  state.collage.lineColor='#ffffff';
  state.collage.guides=true;
  $('collageTemplate').value='columns-2';
  $('collageTemplate').dispatchEvent(new Event('change',{bubbles:true}));
  $('collageGap').value='0';
  $('collageGapValue').textContent='0%';
  $('collageLineStyle').value='none';
  $('collageLineWidth').value='2';
  $('collageLineWidthValue').textContent='2 px';
  $('collageLineColor').value='#ffffff';
  $('collageLineColorValue').textContent='#FFFFFF';
  $('collageGuides').checked=true;
  syncCollageTransformControls();schedulePreview();scheduleEditorHistory();
});
$('collageGap').addEventListener('input',event=>{
  state.collage.gap=+event.target.value;
  $('collageGapValue').textContent=`${state.collage.gap}%`;
  schedulePreview();scheduleEditorHistory();
});
$('collageLineStyle').addEventListener('change',event=>{
  state.collage.lineStyle=event.target.value;
  schedulePreview();scheduleEditorHistory();
});
$('collageLineWidth').addEventListener('input',event=>{
  state.collage.lineWidth=+event.target.value;
  $('collageLineWidthValue').textContent=`${state.collage.lineWidth} px`;
  schedulePreview();scheduleEditorHistory();
});
$('collageLineColor').addEventListener('input',event=>{
  state.collage.lineColor=event.target.value;
  $('collageLineColorValue').textContent=event.target.value.toUpperCase();
  schedulePreview();scheduleEditorHistory();
});
$('collageGuides').addEventListener('change',event=>{
  state.collage.guides=event.target.checked;
  schedulePreview();scheduleEditorHistory();
});
$('collageScale').addEventListener('wheel',event=>{
  if(!state.collage.enabled)return;
  event.preventDefault();
  ensureCollageTransforms();
  const transform=state.collage.items[state.collage.active];
  const step=event.shiftKey?10:5;
  transform.scale=clamp(transform.scale+(event.deltaY<0?step:-step),50,220);
  syncCollageTransformControls();
  schedulePreview();scheduleEditorHistory();
},{passive:false});
canvas.addEventListener('wheel',event=>{
  if(!state.collage.enabled)return;
  event.preventDefault();
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const x=(event.clientX-rect.left)*canvas.width/rect.width;
  const y=(event.clientY-rect.top)*canvas.height/rect.height;
  let hit=null;
  for(const [index,box] of Object.entries(state.collage.bounds||{})) {
    if(x>=box.x&&x<=box.x+box.width&&y>=box.y&&y<=box.y+box.height)hit=+index;
  }
  if(hit===null)return;
  state.collage.active=hit;
  $('collageActivePhoto').value=String(hit);
  syncCollageTransformControls();
  loadActivePhotoAdjustments();
  syncThumbnailSelection();
  const transform=state.collage.items[hit];
  const step=event.shiftKey?10:5;
  transform.scale=clamp(transform.scale+(event.deltaY<0?step:-step),50,220);
  syncCollageTransformControls();
  schedulePreview();scheduleEditorHistory();
},{passive:false});
// Экспорт использует тот же renderTo, что и предпросмотр, но создает отдельный холст
// с выбранным разрешением и кодирует его в формат, указанный пользователем.
function safeName(name){return name.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]+/gu,'_')||'watermarked'}
function timestamp(){
  const date=new Date(), pad=value=>String(value).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3,'0')}`;
}
function outputName(item,ext){return `${safeName(item.name)}_${timestamp()}_watermark.${ext}`}
function canvasBlob(c,type){return new Promise(resolve=>c.toBlob(resolve,type))}
async function makeBlob(item){
  if($('showLogo').checked&&!state.watermark)throw new Error('Логотип ещё не загружен');
  const c=document.createElement('canvas'),cctx=c.getContext('2d');
  const s=settings();
  renderTo(cctx,item.img,s,0,0,item.photoQuality?.scale||s.qualityScale);
  let type=$('format').value;
  const blob=await canvasBlob(c,type);
  if(!blob)throw new Error('Не удалось создать файл');
  return {blob,ext:type==='image/jpeg'?'jpg':type==='image/png'?'png':'webp'};
}
function saveBlob(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function updateDownloadCounter(){
  if(typeof window.recordPhotoDownload!=='function'){
    console.error('Firebase download counter is not initialized');
    return false;
  }
  try{
    await window.recordPhotoDownload();
    return true;
  }catch(error){
    console.error('Failed to update the Firebase download counter',error);
    return false;
  }
}
async function downloadOne(){
  const item=state.images[state.current];if(!item)return;
  try{
    const out=await makeBlob(item);
    saveBlob(out.blob,outputName(item,out.ext));
    const counted=await updateDownloadCounter();
    showToast(counted?'Фотография подготовлена к скачиванию':'Фото подготовлено, но счётчик не обновился');
  }
  catch(e){showToast(e.message||'Ошибка экспорта')}
}
async function downloadAll(){
  if(!state.images.length)return;
  if(state.collage.enabled){
    $('downloadAllBottom').disabled=true;
    try{
      const out=await makeBlob(state.images[state.current]);
      saveBlob(out.blob,`collage_${timestamp()}.${out.ext}`);
      const counted=await updateDownloadCounter();
      showToast(counted?'Коллаж подготовлен к скачиванию':'Коллаж подготовлен, но счётчик не обновился');
    }catch(e){showToast(e.message||'Ошибка экспорта коллажа')}
    $('downloadAllBottom').disabled=false;
    return;
  }
  $('downloadAllBottom').disabled=true;
  const counterUpdates=[];
  for(let i=0;i<state.images.length;i++){
    try{
      const item=state.images[i],out=await makeBlob(item);
      saveBlob(out.blob,outputName(item,out.ext));
      counterUpdates.push(updateDownloadCounter());
      showToast(`Обработка: ${i+1} из ${state.images.length}`);
      await new Promise(r=>setTimeout(r,350));
    }
    catch(e){showToast(`Ошибка: ${state.images[i].name}`)}
  }
  $('downloadAllBottom').disabled=false;
  const results=await Promise.all(counterUpdates);
  showToast(results.every(Boolean)?'Пакетная обработка завершена':'Обработка завершена, но счётчик обновился не полностью');
}
$('downloadCurrent').addEventListener('click',downloadOne);
$('downloadCurrentIcon').addEventListener('click',downloadOne);
$('downloadAllBottom').addEventListener('click',downloadAll);
function resetWatermarkPreferences() {
  commitEditorHistory();
  clearTimeout(watermarkSaveTimer);
  try {
    localStorage.removeItem(watermarkSettingsStorageKey);
  } catch(error) {
    console.error('Unable to clear saved watermark preferences',error);
    showToast('Не удалось очистить сохранённые настройки watermark');
  }
  if(state.customWatermarkUrl)removeCustomWatermarkOption();
  $('watermarkTitle').value='';
  $('watermarkAuthors').value='';
  $('showLogo').checked=true;
  $('watermarkLogo').value='Public-Watermarks/WeazelNewsWatermarkmain.png';
  $('logoScale').value='100';
  $('logoColor').value='#ffffff';
  $('precisePosition').checked=false;
  state.titlePosition='bottom-left';
  state.authorsPosition='bottom-right';
  state.logoPosition='bottom-right';
  state.precisePositionEnabled=false;
  state.allowOverflow=true;
  if($('allowOverflow'))$('allowOverflow').checked=true;
  state.extraLogos.forEach(item=>{if(item.url)URL.revokeObjectURL(item.url);});
  state.extraTexts=[];state.extraLogos=[];state.extraSequence=0;
  state.extraLogoDrawOrder=[];
  state.layerOrder=['titlePosition','authorsPosition','logoPosition'];
  Array.from($('positionTarget').options).forEach(option=>{
    if(option.value.startsWith('extraTextPosition')||option.value.startsWith('extraLogoPosition'))option.remove();
  });
  renderExtraItems();
  state.finePositions={titlePosition:null,authorsPosition:null,logoPosition:null};
  state.textStyles=createDefaultTextStyles();
  state.lastBuiltInWatermarkPath='Public-Watermarks/WeazelNewsWatermarkmain.png';
  $('watermarkLogo').dispatchEvent(new Event('input',{bubbles:true}));
  $('watermarkLogo').dispatchEvent(new Event('change',{bubbles:true}));
  $('positionTarget').value='logoPosition';
  $('positionTarget').dispatchEvent(new Event('input',{bubbles:true}));
  $('positionTarget').dispatchEvent(new Event('change',{bubbles:true}));
  $('precisePosition').dispatchEvent(new Event('change',{bubbles:true}));
  updateTargetEditor();
  updateLogoColorEditor();
  updatePositionGrid();
  refresh();
  scheduleEditorHistory();
  scheduleWatermarkPreferenceSave();
  showToast('Настройки текста и логотипов сброшены');
}
$('resetWatermarkSettings').addEventListener('click',resetWatermarkPreferences);
$('watermarkLogo').addEventListener('change',event=>{
  if(!event.target.value.startsWith('blob:'))state.lastBuiltInWatermarkPath=event.target.value;
  loadWatermark(event.target.value);
  updateLogoColorEditor();
  updateLogoScaleRange();
  scheduleEditorHistory();
  scheduleWatermarkPreferenceSave();
});
$('watermarkUpload').addEventListener('change',event=>{
  uploadWatermark(event.target.files[0]);
  event.target.value='';
});
window.addEventListener('beforeunload',()=>{
  if(state.customWatermarkUrl)URL.revokeObjectURL(state.customWatermarkUrl);
});
loadWatermarkPreferences();
loadWatermark($('watermarkLogo').value);
setupCustomSelects();
updateTargetEditor();
updateLogoColorEditor();
updateLogoScaleRange();
updatePositionGrid();
renderLayers();
updateLabels();
syncPhotoAdjustments();
syncPhotoQuality();
syncActivePhotoSelector();
loadActivePhotoAdjustments();
initializeEditorHistory();
if(pendingWatermarkPreferences)$('restoreWatermarkDialog').showModal();
