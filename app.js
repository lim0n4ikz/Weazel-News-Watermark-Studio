const $ = id => document.getElementById(id);
const tintableWatermarkPath='Public-Watermarks/WeazelNewsWatermarkmain.png';
const state = { images: [], current: 0, watermark: null, watermarkCenterX: 0.5, toastTimer: null,
  titlePosition: 'bottom-left', authorsPosition: 'bottom-right', logoPosition: 'bottom-right',
  positionTarget: 'logoPosition', precisePositionEnabled: false,
  textStyles: {
    titlePosition: { fontFamily: 'Arial', fontSize: 6.5, textColor: '#ffffff' },
    authorsPosition: { fontFamily: 'Arial', fontSize: 6.5, textColor: '#ffffff' }
  },
  finePositions: { titlePosition: null, authorsPosition: null, logoPosition: null },
  watermarkRequest: 0, customWatermarkUrl: null, watermarkTintCache: null,
  positionHoldFrame: null, positionHoldButton: null, positionHoldPointerId: null,
  positionHoldTarget: null, positionHoldLastTime: 0, suppressPositionClickUntil: 0,
  photoAdjustments: {
    exposure:0, contrast:0, highlights:0, shadows:0, temperature:0, tint:0,
    saturation:0, vibrance:0, vignette:0, sharpness:0, grayscale:false
  },
  photoQuality: {strength:0, scale:1},
  previewFrame: null};
const canvas = $('previewCanvas');
const ctx = canvas.getContext('2d');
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
    titleStyle:state.textStyles.titlePosition,
    authorsStyle:state.textStyles.authorsPosition,
    showLogo:$('showLogo').checked,
    logoScale:+$('logoScale').value,
    logoColor:$('watermarkLogo').value===tintableWatermarkPath?$('logoColor').value:null,
    titlePosition:state.titlePosition,
    authorsPosition:state.authorsPosition,
    logoPosition:state.logoPosition,
    precisePositionEnabled:state.precisePositionEnabled,
    finePositions:state.finePositions,
    qualityScale:state.photoQuality.scale
  };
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
  const travel=Math.max(0,available-size);
  return start+travel*value/100;
}
function fineTextX(left,blockWidth,lineWidth,alignment) {
  if(alignment==='center') return left+(blockWidth-lineWidth)/2;
  if(alignment==='right') return left+blockWidth-lineWidth;
  return left;
}
function finePositionForBounds(x,y,width,height,padX,padY,w,h) {
  return {
    x:clamp((x-padX)/Math.max(1,w-2*padX-width)*100,0,100),
    y:clamp((y-padY)/Math.max(1,h-2*padY-height)*100,0,100)
  };
}
function drawWatermark(targetCtx, w, h, s) {
  const padX=Math.max(8,w*.04), padY=Math.max(8,h*.04);
  const logoImage=state.watermark&&s.logoColor?getTintedWatermark(s.logoColor):state.watermark;
  let logoW=0,logoH=0;
  if(logoImage) {
    const ratio=(logoImage.naturalWidth||logoImage.width)/(logoImage.naturalHeight||logoImage.height);
    const scale=s.logoScale/100;
    logoW=Math.min(w*.15*scale,h*.30*ratio*scale);
    logoH=logoW/ratio;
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
  if(s.precisePositionEnabled) {
    Object.keys(bounds).forEach(key=>{
      if(!s.finePositions[key]) {
        const box=bounds[key];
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
  targetCtx.shadowColor='rgba(0,0,0,.6)';
  targetCtx.shadowBlur=Math.max(2,Math.min(w,h)*.008);
  if(drawLogo) targetCtx.drawImage(logoImage,positions.logoPosition.x,positions.logoPosition.y,logoW,logoH);
  targetCtx.textBaseline='middle';
  if(titleLines.length) {
    targetCtx.font=`700 ${baseFont}px "${s.titleStyle.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign=s.precisePositionEnabled?'left':titlePosition.horizontal;
    targetCtx.fillStyle=s.titleStyle.textColor;
    titleLines.forEach((line,index)=>{
      const x=s.precisePositionEnabled
        ?fineTextX(positions.titlePosition.x,titleBlockWidth,targetCtx.measureText(line).width,titlePosition.horizontal)
        :(titlePosition.horizontal==='left'?titleAnchorX:(titlePosition.horizontal==='right'?w-padX:w/2));
      const y=s.precisePositionEnabled?positions.titlePosition.y+titleLineHeight/2:titleTop+titleLineHeight/2;
      targetCtx.fillText(line,x,y+index*titleLineHeight,titleMaxWidth);
    });
  }
  if(authorLines.length) {
    targetCtx.font=`600 ${authorFont}px "${s.authorsStyle.fontFamily}", Arial, sans-serif`;
    targetCtx.textAlign=s.precisePositionEnabled?'left':authorsPosition.horizontal;
    targetCtx.fillStyle=s.authorsStyle.textColor;
    authorLines.forEach((line,index)=>{
      const x=s.precisePositionEnabled
        ?fineTextX(positions.authorsPosition.x,authorBlockWidth,targetCtx.measureText(line).width,authorsPosition.horizontal)
        :(authorsPosition.horizontal==='left'?authorsAnchorX:(authorsPosition.horizontal==='right'?w-padX:w/2));
      const y=s.precisePositionEnabled?positions.authorsPosition.y+authorFont/2:authorTop+authorFont/2;
      targetCtx.fillText(line,x,y+index*authorLineHeight,authorWidth);
    });
  }
  targetCtx.restore();
}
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
function applyPhotoAdjustments(targetCtx) {
  const a=state.photoAdjustments;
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
  const cx=(canvas.width-1)/2,cy=(canvas.height-1)/2;
  const maxDistance=Math.sqrt(cx*cx+cy*cy)||1;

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
      const distance=Math.sqrt((px-cx)*(px-cx)+(py-cy)*(py-cy))/maxDistance;
      const falloff=Math.pow(Math.max(0,distance-.55)/.45,2)*vignette*.75;
      r*=1-falloff;g*=1-falloff;b*=1-falloff;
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
function renderTo(targetCtx, image, s, maxWidth, maxHeight, exportScale=1) {
  const sourceWidth=image.naturalWidth||image.width, sourceHeight=image.naturalHeight||image.height;
  const previewScale=maxWidth>0&&maxHeight>0?Math.min(1,maxWidth/sourceWidth,maxHeight/sourceHeight):1;
  const scale=exportScale>1?exportScale:previewScale;
  const w=Math.max(1,Math.round(sourceWidth*scale)),h=Math.max(1,Math.round(sourceHeight*scale));
  targetCtx.canvas.width=w; targetCtx.canvas.height=h;
  targetCtx.clearRect(0,0,w,h); targetCtx.drawImage(image,0,0,w,h);
  if(state.photoQuality.strength)enhancePhotoQuality(targetCtx);
  applyPhotoAdjustments(targetCtx);
  drawWatermark(targetCtx,w,h,s);
}
function renderPreview() {
  const item=state.images[state.current]; if(!item) return;
  const stage=$('canvasStage'),pixelRatio=Math.min(window.devicePixelRatio||1,1.25);
  const maxPreviewWidth=900,maxPreviewHeight=600;
  const width=Math.min((stage.clientWidth-30)*pixelRatio,maxPreviewWidth);
  const height=Math.min((stage.clientHeight-30)*pixelRatio,maxPreviewHeight);
  renderTo(ctx,item.img,settings(),width,height);
  $('currentName').textContent=item.name;
  $('imagePosition').textContent=`${state.current+1} / ${state.images.length}`;
  [...$('thumbStrip').children].forEach((el,i)=>el.classList.toggle('active',i===state.current));
}
function schedulePreview() {
  if(!state.images.length)return;
  if(state.previewFrame)return;
  state.previewFrame=requestAnimationFrame(()=>{
    state.previewFrame=null;
    renderPreview();
  });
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
    b.addEventListener('click',()=>{state.current=i;schedulePreview()}); $('thumbStrip').append(b);
  });
  if(has)schedulePreview();
}
function plural(n){return n===1?'файл':(n>=2&&n<=4?'файла':'файлов')}
function updateLabels(){
  $('fontSizeValue').textContent=$('fontSize').value+'%';
  $('textColorValue').textContent=$('textColor').value.toUpperCase();
  $('logoScaleValue').textContent=$('logoScale').value+'%';
  $('logoColorValue').textContent=$('logoColor').value.toUpperCase();
}
function refresh(){updateLabels();schedulePreview()}
document.querySelectorAll('input[type="text"],input[type="range"],input[type="color"],input[type="checkbox"],select').forEach(el=>{
  if(['fontFamily','fontSize','textColor'].includes(el.id))return;
  el.addEventListener('input',refresh);
});
['fontFamily','fontSize','textColor'].forEach(id=>$(id).addEventListener('input',()=>{
  const style=state.textStyles[state.positionTarget];
  if(!style)return;
  style.fontFamily=$('fontFamily').value;
  style.fontSize=+$('fontSize').value;
  style.textColor=$('textColor').value;
  refresh();
}));
function updateTargetEditor(){
  const target=state.positionTarget;
  $('textAdvancedSettings').hidden=target==='logoPosition';
  $('textStyleEditor').hidden=target==='logoPosition';
  $('logoEditor').hidden=target!=='logoPosition';
  $('logoAdvancedSettings').hidden=target!=='logoPosition';
  const style=state.textStyles[target];
  if(style) {
    $('fontFamily').value=style.fontFamily;
    $('fontFamily').dispatchEvent(new Event('change',{bubbles:true}));
    $('fontSize').value=style.fontSize;
    $('textColor').value=style.textColor;
  }
  updateLabels();
}
function updateLogoColorEditor(){
  $('logoColorEditor').hidden=$('watermarkLogo').value!==tintableWatermarkPath;
}
function setupCustomSelects() {
  const wrappers=[];
  document.querySelectorAll('select').forEach(select=>{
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
}
function syncPhotoAdjustments(){
  Object.entries(photoRangeKeys).forEach(([id,key])=>{
    state.photoAdjustments[key]=+$(id).value;
  });
  state.photoAdjustments.grayscale=$('photoGrayscale').checked;
  updatePhotoLabels();
  schedulePreview();
}
Object.keys(photoRangeKeys).forEach(id=>{
  $(id).addEventListener('input',()=>{
    syncPhotoAdjustments();
  });
});
$('photoGrayscale').addEventListener('change',syncPhotoAdjustments);
function syncPhotoQuality(){
 state.photoQuality.strength=+$('photoQualityStrength').value;
 state.photoQuality.scale=+$('photoQualityScale').value;
 $('photoQualityStrengthValue').textContent=`${state.photoQuality.strength}%`;
 schedulePreview();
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
  syncPhotoQuality();
});
updatePhotoLabels();
const advancedSettings=document.querySelector('.advanced-settings');
const advancedSummary=advancedSettings.querySelector('summary');
const advancedContent=document.querySelector('.advanced-settings-content');
let advancedAnimation=null, advancedAnimationClosing=false;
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
const dz=$('dropzone');
['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('dragover')}));
['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('dragover')}));
dz.addEventListener('drop',e=>addFiles(e.dataTransfer.files));
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{if(!e.target.closest('#dropzone')){e.preventDefault();if(e.dataTransfer.files.length)addFiles(e.dataTransfer.files)}});
$('prevImage').addEventListener('click',()=>{if(state.images.length){state.current=(state.current-1+state.images.length)%state.images.length;schedulePreview()}});
$('nextImage').addEventListener('click',()=>{if(state.images.length){state.current=(state.current+1)%state.images.length;schedulePreview()}});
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
  const s=settings();
  renderTo(cctx,item.img,s,0,0,s.qualityScale);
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
$('watermarkLogo').addEventListener('change',event=>{
  loadWatermark(event.target.value);
  updateLogoColorEditor();
});
$('watermarkUpload').addEventListener('change',event=>{
  uploadWatermark(event.target.files[0]);
  event.target.value='';
});
window.addEventListener('beforeunload',()=>{
  if(state.customWatermarkUrl)URL.revokeObjectURL(state.customWatermarkUrl);
});
loadWatermark($('watermarkLogo').value);
setupCustomSelects();
updateTargetEditor();
updateLogoColorEditor();
updatePositionGrid();
updateLabels();
syncPhotoQuality();
