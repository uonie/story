import { t } from './i18n.js';

export const CUSTOMER_LOGO_TYPES='image/png,image/jpeg,image/webp';
export const CUSTOMER_LOGO_LIMIT=24*1024;
const MAX_FILE_BYTES=8*1024*1024,MAX_SIDE=4096,OUTPUT_SIDE=96;
const PNG_URL='data:image/png;base64,';
const crcTable=Uint32Array.from({length:256},(_,value)=>{
  for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0xedb88320:0);
  return value;
});

function pngSize(bytes,checkCrc=false) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<45||view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a||view.getUint32(8)!==13||view.getUint32(12)!==0x49484452)return null;
  const width=view.getUint32(16),height=view.getUint32(20);
  let hasPixels=false;
  for(let offset=8;offset+12<=bytes.length;){
    const length=view.getUint32(offset),type=view.getUint32(offset+4),end=offset+8+length;
    if(end+4>bytes.length||type===0x6163544c)return null; // acTL marks an animated PNG.
    if(checkCrc){
      let crc=0xffffffff;
      for(let index=offset+4;index<end;index++)crc=(crc>>>8)^crcTable[(crc^bytes[index])&255];
      if((~crc>>>0)!==view.getUint32(end))return null;
    }
    if(type===0x49444154&&length>0)hasPixels=true;
    if(type===0x49454e44)return hasPixels&&length===0&&end+4===bytes.length?{width,height}:null;
    offset=end+4;
  }
  return null;
}

function jpegSize(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let index=2;index+4<bytes.length;){
    if(bytes[index]!==0xff)return null;
    while(bytes[index]===0xff)index++;
    const type=bytes[index++];
    if(type===0xd9||type===0xda||index+2>bytes.length)return null;
    const length=view.getUint16(index);
    if(length<2||index+length>bytes.length)return null;
    if(type>=0xc0&&type<=0xcf&&![0xc4,0xc8,0xcc].includes(type)){
      return length>=8?{width:view.getUint16(index+5),height:view.getUint16(index+3)}:null;
    }
    index+=length;
  }
  return null;
}

function webpSize(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<25||view.getUint32(8)!==0x57454250)return null;
  const type=view.getUint32(12),length=view.getUint32(16,true);
  if(20+length>bytes.length)return null;
  if(type===0x56503858&&length>=10&&!(bytes[20]&2)){
    const read24=offset=>bytes[offset]+bytes[offset+1]*256+bytes[offset+2]*65536;
    return {width:1+read24(24),height:1+read24(27)};
  }
  if(type===0x56503820&&length>=10&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a){
    return {width:view.getUint16(26,true)&0x3fff,height:view.getUint16(28,true)&0x3fff};
  }
  if(type===0x5650384c&&length>=5&&bytes[20]===0x2f){
    const size=view.getUint32(21,true);
    return {width:1+(size&0x3fff),height:1+((size>>>14)&0x3fff)};
  }
  return null;
}

function pngBytes(value) {
  const invalid=()=>new Error(t('工作区 Logo 格式、尺寸或大小无效。'));
  if(typeof value!=='string'||value.length>CUSTOMER_LOGO_LIMIT||!value.startsWith(PNG_URL))throw invalid();
  const encoded=value.slice(PNG_URL.length);
  if(encoded.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw invalid();
  let bytes;
  try {bytes=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0));}
  catch {throw invalid();}
  const size=pngSize(bytes,true);
  if(!size||!size.width||size.width!==size.height||size.width>OUTPUT_SIDE)throw invalid();
  return bytes;
}

export function validateCustomerLogo(value) {
  pngBytes(value);
  return value;
}

async function decodeBitmap(bytes,type) {
  try {return await createImageBitmap(new Blob([bytes],{type}));}
  catch {throw new Error(t('无法读取 Logo 图片，请换一张有效的图片。'));}
}

export async function checkCustomerLogoPixels(value) {
  const bitmap=await decodeBitmap(pngBytes(value),'image/png');
  bitmap.close();
}

export async function prepareCustomerLogo(file) {
  if(file.size>MAX_FILE_BYTES)throw new Error(t('Logo 图片不能超过 8 MB。'));
  const bytes=new Uint8Array(await file.arrayBuffer());
  let type,size;
  if(bytes[0]===137&&bytes[1]===80){type='image/png';size=pngSize(bytes);}
  else if(bytes[0]===255&&bytes[1]===216){type='image/jpeg';size=jpegSize(bytes);}
  else if(bytes[0]===82&&bytes[1]===73&&bytes[2]===70&&bytes[3]===70){type='image/webp';size=webpSize(bytes);}
  if(!size||!size.width||!size.height)throw new Error(t('请选择有效的静态 PNG、JPEG 或 WebP 图片。'));
  if(size.width!==size.height)throw new Error(t('Logo 必须是方形图片，不会自动裁剪。'));
  if(size.width>MAX_SIDE)throw new Error(t('Logo 图片边长不能超过 4096 像素。'));
  const bitmap=await decodeBitmap(bytes,type);
  try {
    if(bitmap.width!==size.width||bitmap.height!==size.height)throw new Error(t('工作区 Logo 格式、尺寸或大小无效。'));
    const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
    if(!context)throw new Error(t('此浏览器无法处理 Logo 图片。'));
    for(const max of [OUTPUT_SIDE,64]){
      canvas.width=canvas.height=Math.min(bitmap.width,max);
      context.imageSmoothingQuality='high';
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const logo=canvas.toDataURL('image/png');
      if(logo.length<=CUSTOMER_LOGO_LIMIT)return validateCustomerLogo(logo);
    }
    throw new Error(t('工作区 Logo 格式、尺寸或大小无效。'));
  }finally{bitmap.close();}
}
