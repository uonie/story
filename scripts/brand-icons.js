// Regenerates the committed PNG icons in src/brand from the Story mark (src/brand/story.svg).
// Run once with `node scripts/brand-icons.js` after changing the mark; it is not part of the build.
import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const TOP=[0x02,0x84,0xc7],BOTTOM=[0x0c,0x4a,0x6e];
const SAMPLES=8,HALF_STROKE=5.5/2,FLATTEN=32;

// Each wave is `M13 y q4.75 -6 9.5 0 t9.5 0 t9.5 0 t9.5 0`: four quadratic arcs whose control points
// alternate above and below the baseline (smooth `t` reflects the previous control point).
function wave(y,color){
  const segments=[];
  let x=13,from=[13,y];
  for(let arc=0;arc<4;arc++,x+=9.5){
    const control=[x+4.75,y+(arc%2?6:-6)],to=[x+9.5,y];
    for(let i=1;i<=FLATTEN;i++){
      const t=i/FLATTEN,u=1-t,point=[u*u*(x)+2*u*t*control[0]+t*t*to[0],u*u*y+2*u*t*control[1]+t*t*to[1]];
      segments.push([from,point]);from=point;
    }
  }
  return {color,segments,top:y-6-HALF_STROKE,bottom:y+6+HALF_STROKE};
}
// Painted in SVG order, so later waves sit on top.
const WAVES=[wave(22,[0xff,0xff,0xff]),wave(33,[0xba,0xe6,0xfd]),wave(44,[0x34,0xd3,0x99])];

function nearSegment(x,y,[[ax,ay],[bx,by]]){
  const dx=bx-ax,dy=by-ay,t=Math.min(1,Math.max(0,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
  return (x-ax-t*dx)**2+(y-ay-t*dy)**2<=HALF_STROKE**2;
}

function inRoundedSquare(x,y,radius){
  const cx=Math.min(Math.max(x,radius),64-radius),cy=Math.min(Math.max(y,radius),64-radius);
  return x>=0&&x<=64&&y>=0&&y<=64&&(x-cx)**2+(y-cy)**2<=radius**2;
}

// Same geometry as story.svg in its 64×64 viewBox; the tile is a vertical gradient over its full height.
function sample(x,y,radius){
  if(!inRoundedSquare(x,y,radius))return null;
  for(let i=WAVES.length-1;i>=0;i--){
    const {color,segments,top,bottom}=WAVES[i];
    if(y<top||y>bottom||x<13-HALF_STROKE||x>51+HALF_STROKE)continue;
    const first=Math.max(0,Math.floor((x-HALF_STROKE-13)/9.5*FLATTEN)-1),last=Math.min(segments.length-1,Math.ceil((x+HALF_STROKE-13)/9.5*FLATTEN)+1);
    for(let s=first;s<=last;s++)if(nearSegment(x,y,segments[s]))return color;
  }
  const t=y/64;
  return TOP.map((top,i)=>top+(BOTTOM[i]-top)*t);
}

function render(size,radius){
  const pixels=Buffer.alloc(size*(size*4+1));
  for(let py=0;py<size;py++){
    pixels[py*(size*4+1)]=0;
    for(let px=0;px<size;px++){
      let r=0,g=0,b=0,a=0;
      for(let sy=0;sy<SAMPLES;sy++)for(let sx=0;sx<SAMPLES;sx++){
        const color=sample((px+(sx+.5)/SAMPLES)*64/size,(py+(sy+.5)/SAMPLES)*64/size,radius);
        if(!color)continue;
        r+=color[0];g+=color[1];b+=color[2];a++;
      }
      const at=py*(size*4+1)+1+px*4;
      if(a){pixels[at]=Math.round(r/a);pixels[at+1]=Math.round(g/a);pixels[at+2]=Math.round(b/a);}
      pixels[at+3]=Math.round(a*255/SAMPLES**2);
    }
  }
  return png(size,pixels);
}

const crcTable=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc(buffer){let c=0xffffffff;for(const byte of buffer)c=crcTable[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function chunk(type,data){
  const body=Buffer.concat([Buffer.from(type,'latin1'),data]),out=Buffer.alloc(body.length+8);
  out.writeUInt32BE(data.length,0);body.copy(out,4);out.writeUInt32BE(crc(body),body.length+4);
  return out;
}
function png(size,pixels){
  const header=Buffer.alloc(13);
  header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header.set([8,6,0,0,0],8);
  return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}

for(const size of [32,192,512])await writeFile(`src/brand/story-${size}.png`,render(size,14));
// iOS applies its own mask, so the touch icon fills the whole square without transparent corners.
await writeFile('src/brand/apple-touch-icon.png',render(180,0));
console.log('Brand icons written to src/brand');
