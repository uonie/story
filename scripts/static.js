import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json; charset=utf-8'};
const policy="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export function staticHandler(root, {hosted=false}={}) {
  const src = resolve(root,'src')+sep;
  return async (req,res) => {
    try {
      const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      const index=path==='/'||path==='/index.html';
      const file=resolve(root,'.'+(index?'/index.html':path));
      // Check the resolved path as well as the URL, including encoded separators.
      if(!['GET','HEAD'].includes(req.method)||(!index&&(!path.startsWith('/src/')||!file.startsWith(src)))){
        res.writeHead(404).end('Not found');return;
      }
      let contents=await readFile(file);
      if(index&&hosted)contents=contents.toString('utf8')
        .replace('</head>','<meta name="udon-mode" content="hosted">\n  </head>');
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':policy,'Referrer-Policy':'no-referrer'});
      res.end(req.method==='HEAD'?undefined:contents);
    }catch(error){
      res.writeHead(['ENOENT','EISDIR','ENOTDIR'].includes(error.code)?404:400).end('Resource unavailable');
    }
  };
}
