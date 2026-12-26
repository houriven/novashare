/* Convert supported local images to the existing JPEG storage format. */
window.NovaVideoCover = Object.freeze({
 async prepare(file) {
  if (!file || !/\.(jpe?g|png|webp)$/i.test(file.name) || (file.type && !['image/jpeg','image/png','image/webp'].includes(file.type))) throw Error('请选择 JPG、PNG 或 WebP 图片。');
  if (!file.size || file.size>2000000) throw Error('封面图片须大于 0 且不超过 2 MB。');
  const url=URL.createObjectURL(file), img=new Image();
  try {
   img.src=url; await img.decode();
   if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth*img.naturalHeight>40000000) throw Error('图片尺寸过大或无效。');
   const canvas=document.createElement('canvas');
   for (const limit of [1920,1280,960,640]) {
    const scale=Math.min(1,limit/Math.max(img.naturalWidth,img.naturalHeight));
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',.85));
    if(blob&&blob.size<=1000000)return blob;
   }
   throw Error('无法将封面压缩到 1 MB 以内。');
  } finally { URL.revokeObjectURL(url); }
 }
});
