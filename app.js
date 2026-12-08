const $ = id => document.getElementById(id);
const state = { images: [], current: 0, watermark: null, watermarkCenterX: 0.5, toastTimer: null };
const SETTINGS_STORAGE_KEY='weazel-watermark-settings';
const canvas = $('previewCanvas');
const ctx = canvas.getContext('2d');
const watermarkImage = new Image();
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
watermarkImage.onload = () => {
  try {
    state.watermarkCenterX=visibleImageCenterX(watermarkImage);
  } catch(error) {
    showToast(`Не удалось определить центр логотипа: ${error.message}`);
    return;
  }
  state.watermark = watermarkImage;
  if (state.images.length) renderPreview();
};
watermarkImage.onerror = () => showToast('Не удалось загрузить WeazelNewsWatermark.png');
watermarkImage.src = 'WeazelNewsWatermark.png';

function showToast(message) {
  const el = $('toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => resolve({file, img, url, name:file.name});
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось открыть изображение')); };
    img.src = url;
  });
}
async function addFiles(files) {
  const accepted = [...files].filter(f => f.type.startsWith('image/'));
  if (!accepted.length) return showToast('Выберите файлы изображений.');
  let added = 0;
  for (const file of accepted) {
    try { state.images.push(await fileToImage(file)); added++; }
    catch { showToast(`Не удалось открыть ${file.name}`); }
  }
  if (added) { state.current = state.images.length - added; updateUI(); showToast(`Добавлено фотографий: ${added}`); }
}
function settings() {
  return {
    title:$('watermarkTitle').value.trim(),
    authors:$('watermarkAuthors').value.split(',').map(author=>author.trim()).filter(Boolean),
    fontFamily:$('fontFamily').value,
    fontSize:+$('fontSize').value,
    textColor:$('textColor').value,
    showLogo:$('showLogo').checked
  };
}
function saveSettings(){
  const values={
    title:$('watermarkTitle').value,
    authors:$('watermarkAuthors').value,
    fontFamily:$('fontFamily').value,
    fontSize:$('fontSize').value,
    textColor:$('textColor').value,
    showLogo:$('showLogo').checked,
    format:$('format').value
  };
  try{localStorage.setItem(SETTINGS_STORAGE_KEY,JSON.stringify(values))}
  catch(error){showToast('Не удалось сохранить настройки в браузере')}
}
function restoreSettings(){
  let values;
  try{values=JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)||'null')}
  catch(error){values=null}
  if(!values)return;
  if(typeof values.title==='string')$('watermarkTitle').value=values.title;
  if(typeof values.authors==='string')$('watermarkAuthors').value=values.authors;
  if(typeof values.fontFamily==='string')$('fontFamily').value=values.fontFamily;
  if(typeof values.fontSize==='string')$('fontSize').value=values.fontSize;
  if(typeof values.textColor==='string')$('textColor').value=values.textColor;
  if(typeof values.showLogo==='boolean')$('showLogo').checked=values.showLogo;
  if(typeof values.format==='string')$('format').value=values.format;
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
function drawWatermark(targetCtx, w, h, s) {
  const padX=Math.max(8,w*.04), padY=Math.max(8,h*.04);
  let logoW=0,logoH=0;
  if(state.watermark) {
    const ratio=state.watermark.naturalWidth/state.watermark.naturalHeight;
    logoW=Math.min(w*.15,h*.30*ratio);
    logoH=logoW/ratio;
  }
  const nickGap=Math.max(4,h*.006);
  const baseFont=Math.max(12,Math.min(w,h)*s.fontSize/100);
  const maxTitleWidth=Math.max(0,w/2-padX);
  const titleLineHeight=baseFont*1.15;
  const titleLines=[];
  targetCtx.save();
  targetCtx.font=`600 ${baseFont}px "${s.fontFamily}", Arial, sans-serif`;
  let titleLine='';
  for(const word of s.title.split(/\s+/).filter(Boolean)) {
    const candidate=titleLine?`${titleLine} ${word}`:word;
    if(targetCtx.measureText(candidate).width<=maxTitleWidth) {
      titleLine=candidate;
      continue;
    }
    if(titleLine) titleLines.push(titleLine);
    titleLine='';
    if(targetCtx.measureText(word).width<=maxTitleWidth) {
      titleLine=word;
      continue;
    }
    for(const character of word) {
      if(titleLine&&targetCtx.measureText(titleLine+character).width>maxTitleWidth) {
        titleLines.push(titleLine);
        titleLine='';
      }
      titleLine+=character;
    }
  }
  if(titleLine) titleLines.push(titleLine);
  const authorFont=Math.max(10,Math.min(logoW*.22,baseFont*.69));
  const authorLineHeight=authorFont*1.15;
  targetCtx.font=`600 ${authorFont}px "DM Sans", Arial, sans-serif`;
  const authorLines=wrapAuthors(targetCtx,s.authors,logoW);
  const authorBlockHeight=authorLines.length?authorFont+(authorLines.length-1)*authorLineHeight:0;
  const authorTop=h-padY-authorBlockHeight;
  const logoY=authorTop-(authorLines.length?nickGap:0)-logoH;
  const logoX=w-padX-logoW;
  const logoCenterX=logoX+logoW*state.watermarkCenterX;
  const titleBottom=h-padY-baseFont/2;
  targetCtx.shadowColor='rgba(0,0,0,.6)';
  targetCtx.shadowBlur=Math.max(2,Math.min(w,h)*.008);
  if(s.showLogo&&state.watermark) targetCtx.drawImage(state.watermark,logoX,logoY,logoW,logoH);
  targetCtx.fillStyle=s.textColor;
  targetCtx.textBaseline='middle';
  if(titleLines.length) {
    targetCtx.font=`700 ${baseFont}px "${s.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign='left';
    titleLines.forEach((line,index)=>{
      const y=titleBottom-(titleLines.length-1-index)*titleLineHeight;
      targetCtx.fillText(line,padX,y,maxTitleWidth);
    });
  }
  if(authorLines.length) {
    targetCtx.font=`600 ${authorFont}px "${s.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign='center';
    authorLines.forEach((line,index)=>{
      targetCtx.fillText(line,logoCenterX,authorTop+authorFont/2+index*authorLineHeight);
    });
  }
  targetCtx.restore();
}
function renderTo(targetCtx, image, s) {
  const w=image.naturalWidth||image.width, h=image.naturalHeight||image.height;
  targetCtx.canvas.width=w; targetCtx.canvas.height=h;
  targetCtx.clearRect(0,0,w,h); targetCtx.drawImage(image,0,0,w,h);
  drawWatermark(targetCtx,w,h,s);
}
function renderPreview() {
  const item=state.images[state.current]; if(!item) return;
  renderTo(ctx,item.img,settings());
  $('currentName').textContent=item.name;
  $('imagePosition').textContent=`${state.current+1} / ${state.images.length}`;
  [...$('thumbStrip').children].forEach((el,i)=>el.classList.toggle('active',i===state.current));
}
function updateUI() {
  const has=state.images.length>0;
  $('dropzone').classList.toggle('hidden',has); $('previewWrap').classList.toggle('hidden',!has);
  $('imageCount').textContent=`${state.images.length} ${plural(state.images.length)}`;
  $('downloadCount').textContent=has?`(${state.images.length})`:'';
  $('bottomCount').textContent=has?`(${state.images.length})`:'';
  $('downloadAll').disabled=!has; $('downloadAllBottom').disabled=!has; $('downloadCurrent').disabled=!has;
  $('thumbStrip').innerHTML='';
  state.images.forEach((item,i)=>{
    const b=document.createElement('button'); b.className='thumb'+(i===state.current?' active':''); b.title=item.name;
    const im=document.createElement('img'); im.src=item.url; im.alt=item.name; b.append(im);
    b.addEventListener('click',()=>{state.current=i;renderPreview()}); $('thumbStrip').append(b);
  });
  if(has) renderPreview();
}
function plural(n){return n===1?'файл':(n>=2&&n<=4?'файла':'файлов')}
function updateLabels(){
  $('fontSizeValue').textContent=$('fontSize').value+'%';
  $('textColorValue').textContent=$('textColor').value.toUpperCase();
}
function refresh(){updateLabels();saveSettings();if(state.images.length)renderPreview()}
document.querySelectorAll('input[type="text"],input[type="range"],input[type="color"],input[type="checkbox"],select').forEach(el=>el.addEventListener('input',refresh));
$('imageInput').addEventListener('change',e=>{addFiles(e.target.files);e.target.value=''});
const dz=$('dropzone');
['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('dragover')}));
['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('dragover')}));
dz.addEventListener('drop',e=>addFiles(e.dataTransfer.files));
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{if(!e.target.closest('#dropzone')){e.preventDefault();if(e.dataTransfer.files.length)addFiles(e.dataTransfer.files)}});
$('prevImage').addEventListener('click',()=>{if(state.images.length){state.current=(state.current-1+state.images.length)%state.images.length;renderPreview()}});
$('nextImage').addEventListener('click',()=>{if(state.images.length){state.current=(state.current+1)%state.images.length;renderPreview()}});
$('removeCurrent').addEventListener('click',()=>{
  const item=state.images.splice(state.current,1)[0];if(item)URL.revokeObjectURL(item.url);
  state.current=Math.max(0,Math.min(state.current,state.images.length-1));updateUI();
});
function safeName(name){return name.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]+/gu,'_')||'watermarked'}
function timestamp(){
  const date=new Date(), pad=value=>String(value).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3,'0')}`;
}
function outputName(item,ext){return `${safeName(item.name)}_${timestamp()}_watermark.${ext}`}
function canvasBlob(c,type){return new Promise(resolve=>c.toBlob(resolve,type))}
async function makeBlob(item){
  if($('showLogo').checked&&!state.watermark)throw new Error('Водяной знак ещё не загружен');
  const c=document.createElement('canvas'),cctx=c.getContext('2d');
  renderTo(cctx,item.img,settings());
  let type=$('format').value;
  const blob=await canvasBlob(c,type);
  if(!blob)throw new Error('Не удалось создать файл');
  return {blob,ext:type==='image/jpeg'?'jpg':type==='image/png'?'png':'webp'};
}
function saveBlob(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function downloadOne(){
  const item=state.images[state.current];if(!item)return;
  try{const out=await makeBlob(item);saveBlob(out.blob,outputName(item,out.ext));showToast('Фотография подготовлена к скачиванию')}
  catch(e){showToast(e.message||'Ошибка экспорта')}
}
async function downloadAll(){
  if(!state.images.length)return;
  $('downloadAll').disabled=$('downloadAllBottom').disabled=true;
  for(let i=0;i<state.images.length;i++){
    try{const item=state.images[i],out=await makeBlob(item);saveBlob(out.blob,outputName(item,out.ext));showToast(`Обработка: ${i+1} из ${state.images.length}`);await new Promise(r=>setTimeout(r,350))}
    catch(e){showToast(`Ошибка: ${state.images[i].name}`)}
  }
  $('downloadAll').disabled=$('downloadAllBottom').disabled=false;
  showToast('Пакетная обработка завершена');
}
$('downloadCurrent').addEventListener('click',downloadOne);
$('downloadAll').addEventListener('click',downloadAll);
$('downloadAllBottom').addEventListener('click',downloadAll);
restoreSettings();
updateLabels();
