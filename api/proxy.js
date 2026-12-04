const TARGET      = 'https://blog-crypto.havaianabrasiloficial.workers.dev';
const TARGET_HOST = new URL(TARGET).host;
const HOST_ESC    = TARGET_HOST.replace(/\./g, '\\.');

module.exports = async function handler(req, res) {
  try {
    // ---------- URL de destino ----------
    const targetPath  = String(req.query.__p || '').replace(/^\/+/, '');
    const targetQuery = { ...req.query };
    delete targetQuery.__p;
    const qs = new URLSearchParams(targetQuery).toString();
    const targetUrl = TARGET + '/' + targetPath + (qs ? '?' + qs : '');

    // ---------- Headers pro fetch ----------
    const fetchHeaders = {};
    ['accept','accept-language','user-agent','authorization','content-type'].forEach(h => {
      if (req.headers[h]) fetchHeaders[h] = req.headers[h];
    });
    fetchHeaders['host']    = TARGET_HOST;
    fetchHeaders['referer'] = TARGET;
    if (req.headers.cookie) fetchHeaders.cookie = req.headers.cookie;

    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') body = req;

    const response = await fetch(targetUrl, {
      method: req.method,
      headers: fetchHeaders,
      body,
      redirect: 'manual',
    });

    // ---------- Redirects HTTP ----------
    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (loc) {
        let abs;
        try { abs = new URL(loc, TARGET); } catch { abs = null; }
        if (!abs || abs.host !== TARGET_HOST) {
          res.statusCode = 403;
          res.setHeader('content-type', 'text/plain; charset=utf-8');
          res.end('Redirect externo bloqueado: ' + loc);
          return;
        }
        res.statusCode = response.status;
        res.setHeader('location', '/p' + abs.pathname + abs.search);
        res.end();
        return;
      }
    }

    // ---------- Headers de resposta ----------
    const respHeaders = {};
    response.headers.forEach((value, key) => {
      const k = key.toLowerCase();
      if ([
        'x-frame-options','content-security-policy','content-security-policy-report-only',
        'content-length','content-encoding','transfer-encoding','connection','set-cookie',
      ].includes(k)) return;
      respHeaders[key] = value;
    });
    respHeaders['access-control-allow-origin'] = '*';

    const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    if (setCookies.length) {
      respHeaders['set-cookie'] = setCookies.map(c =>
        c.replace(/;\s*domain=[^;]+/gi, '').replace(/;\s*secure/gi, '')
      );
    }

    // ---------- Corpo ----------
    const contentType = response.headers.get('content-type') || '';
    const rawBuf = Buffer.from(await response.arrayBuffer());
    let outBuf = rawBuf;

    if (contentType.includes('text/html')) {
      let html = rawBuf.toString('utf8');

      // 1. Meta refresh externo → remove
      html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']refresh["'][^>]*>/gi, function (m) {
        var urlMatch = m.match(/url\s*=\s*([^"'\s;>]+)/i);
        if (!urlMatch) return m;
        var u = urlMatch[1];
        var isExt = true;
        try { isExt = new URL(u, TARGET).host !== TARGET_HOST; } catch (e) {}
        if (isExt) return '';
        return m.replace(u, '/p' + u.replace(TARGET, ''));
      });

      // 2. URLs absolutas do destino → /p
      html = html.replace(new RegExp('https?://' + HOST_ESC, 'g'), '/p');
      html = html.replace(new RegExp('//' + HOST_ESC, 'g'), '/p');

      // 3. Caminhos absolutos → /p/...
      html = html.replace(
        /(\s(?:href|src|action|poster|data-src|data-href)\s*=\s*["'])\/(?!\/)/gi,
        '$1/p/'
      );

      // 4. srcset
      html = html.replace(
        /(\s(?:srcset|data-srcset)\s*=\s*["'])([^"']+)/gi,
        function (m, prefix, val) {
          return prefix + val.split(',').map(function (part) {
            return part
              .replace(/(^|\s)\/(?!\/)/, '$1/p/')
              .replace(new RegExp('https?://' + HOST_ESC, 'g'), '/p');
          }).join(',');
        }
      );

      // 5. target="_blank/_top/_parent" → _self
      html = html.replace(
        /(\starget\s*=\s*["'])(_blank|_top|_parent|blank|top|parent)(["'])/gi,
        '$1_self$3'
      );

      // 6. Script anti-navegação reforçado
      const anti = `<script>(function(){try{
var SELF=location.origin;
function isExt(u){
  if(!u)return false;
  if(/^(#|javascript:|about:|data:|blob:|mailto:|tel:)/i.test(u))return false;
  try{return new URL(u,location.href).origin!==SELF;}catch(e){return false;}
}

// --- Location.href ---
try{
  var dHref=Object.getOwnPropertyDescriptor(Location.prototype,'href');
  if(dHref&&dHref.set){
    Object.defineProperty(Location.prototype,'href',{get:dHref.get,set:function(u){
      if(isExt(u)){console.warn('[anti-nav] href blocked:',u);return;}
      dHref.set.call(this,u);
    }});
  }
}catch(e){}

// --- Location.assign ---
try{
  var _a=Location.prototype.assign;
  Location.prototype.assign=function(u){
    if(isExt(u)){console.warn('[anti-nav] assign blocked:',u);return;}
    _a.call(this,u);
  };
}catch(e){}

// --- Location.replace ---
try{
  var _r=Location.prototype.replace;
  Location.prototype.replace=function(u){
    if(isExt(u)){console.warn('[anti-nav] replace blocked:',u);return;}
    _r.call(this,u);
  };
}catch(e){}

// --- window.open ---
try{
  var _o=window.open;
  window.open=function(u,n,f){
    if(!n||/^_(blank|top|parent)$/.test(n))n='_self';
    return _o.call(window,u,'_self',f);
  };
}catch(e){}

// --- target em anchors/forms ---
function fixTargets(root){
  var R=root||document;
  var e=R.querySelectorAll('a[target],area[target],form[target],base[target]');
  for(var i=0;i<e.length;i++){
    if(/^_(blank|top|parent)$/.test(e[i].target))e[i].target='_self';
  }
}
fixTargets();
if(window.MutationObserver){
  new MutationObserver(function(ms){
    for(var i=0;i<ms.length;i++){
      var an=ms[i].addedNodes;
      for(var k=0;k<an.length;k++){var n=an[k];
        if(n.nodeType===1)fixTargets(n);
      }
    }
  }).observe(document.documentElement,{childList:true,subtree:true});
}

// --- Captura clique em link externo ---
document.addEventListener('click',function(e){
  var el=e.target;
  while(el&&el!==document){
    if(el.tagName==='A'||el.tagName==='AREA'){
      var h=el.getAttribute('href')||el.href;
      if(isExt(h)){
        console.warn('[anti-nav] click blocked:',h);
        e.preventDefault();
        e.stopImmediatePropagation();
        return false;
      }
      break;
    }
    el=el.parentElement;
  }
},true);

// --- Captura submit externo ---
document.addEventListener('submit',function(e){
  var f=e.target;
  if(f&&f.action&&isExt(f.action)){
    console.warn('[anti-nav] submit blocked:',f.action);
    e.preventDefault();
    e.stopImmediatePropagation();
    return false;
  }
},true);
}catch(e){console.warn('[anti-nav] error',e)}})();</script>`;

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/(<head[^>]*>)/i, '$1' + anti);
      } else {
        html = anti + html;
      }

      outBuf = Buffer.from(html, 'utf8');
      respHeaders['content-type'] = 'text/html; charset=utf-8';
    } else if (contentType.includes('text/css')) {
      let css = rawBuf.toString('utf8');
      css = css.replace(new RegExp('https?://' + HOST_ESC, 'g'), '/p');
      css = css.replace(/url\(\s*(["']?)\/(?!\/)/g, 'url($1/p/');
      outBuf = Buffer.from(css, 'utf8');
      respHeaders['content-type'] = 'text/css; charset=utf-8';
    }

    respHeaders['content-length'] = outBuf.length;
    res.writeHead(response.status, respHeaders);
    res.end(outBuf);

  } catch (err) {
    res.statusCode = 502;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end('Proxy error: ' + err.message);
  }
};
