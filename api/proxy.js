// ============================================================
//  Proxy serverless Vercel — anti-navegação reforçado
// ============================================================

const TARGET      = 'https://blog-crypto.havaianabrasiloficial.workers.dev';
const TARGET_HOST = new URL(TARGET).host;
const TARGET_ESC  = TARGET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = async function handler(req, res) {
  try {
    const targetPath  = String(req.query.__p || '').replace(/^\/+/, '');
    const targetQuery = { ...req.query };
    delete targetQuery.__p;
    const qs = new URLSearchParams(targetQuery).toString();
    const targetUrl = TARGET + '/' + targetPath + (qs ? '?' + qs : '');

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

    // Redirects
    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (loc) {
        let abs;
        try { abs = new URL(loc, TARGET); } catch { abs = null; }
        if (!abs || abs.host !== TARGET_HOST) {
          res.statusCode = 403;
          res.setHeader('content-type', 'text/plain; charset=utf-8');
          res.end('Redirect externo bloqueado.');
          return;
        }
        res.statusCode = response.status;
        res.setHeader('location', '/proxy' + abs.pathname + abs.search);
        res.end();
        return;
      }
    }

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

    const contentType = response.headers.get('content-type') || '';
    const rawBuf = Buffer.from(await response.arrayBuffer());
    let outBuf = rawBuf;

    if (contentType.includes('text/html')) {
      let html = rawBuf.toString('utf8');

      html = html.replace(new RegExp(TARGET_ESC, 'g'), '');
      html = html.replace(new RegExp('https?://' + TARGET_HOST.replace(/\./g, '\\.'), 'g'), '');
      html = html.replace(
        /(\starget\s*=\s*["'])(_blank|_top|_parent|blank|top|parent)(["'])/gi,
        '$1_self$3'
      );

      const anti = `<script>(function(){try{
var SELF=location.origin;
function isExternal(href){
  if(!href)return false;
  if(href.charAt(0)==='#'||href.indexOf('javascript:')===0||href.indexOf('about:')===0||href.indexOf('data:')===0||href.indexOf('blob:')===0)return false;
  try{var u=new URL(href,location.href);return u.origin!==SELF;}catch(e){return false;}
}
function fixEls(root){
  var R=root||document;
  var els=R.querySelectorAll('a[target],area[target],form[target]');
  for(var i=0;i<els.length;i++){var t=els[i].target;
    if(t==='_blank'||t==='_top'||t==='_parent'||t==='blank'||t==='top'||t==='parent')els[i].target='_self';}
  var bs=R.querySelectorAll('base[target]');
  for(var j=0;j<bs.length;j++)bs[j].target='_self';
}
fixEls();
if(window.MutationObserver)new MutationObserver(function(ms){
  for(var i=0;i<ms.length;i++){var an=ms[i].addedNodes;
    for(var k=0;k<an.length;k++){var n=an[k];
      if(n.nodeType===1){
        if(n.tagName==='A'||n.tagName==='AREA'||n.tagName==='FORM'||n.tagName==='BASE'){
          var t=n.target;
          if(t==='_blank'||t==='_top'||t==='_parent'||t==='blank'||t==='top'||t==='parent')n.target='_self';}
        if(n.querySelectorAll)fixEls(n);}}}
}).observe(document.documentElement,{childList:true,subtree:true});

// Bloqueia cliques em links externos (capture + stopImmediatePropagation)
document.addEventListener('click',function(e){
  var el=e.target;
  while(el&&el!==document){
    if(el.tagName==='A'||el.tagName==='AREA'){
      var href=el.getAttribute('href')||el.href;
      if(isExternal(href)){e.preventDefault();e.stopImmediatePropagation();return false;}
      break;
    }
    el=el.parentElement;
  }
},true);

// Bloqueia submit de forms para fora
document.addEventListener('submit',function(e){
  var f=e.target;
  if(f&&f.action&&isExternal(f.action)){e.preventDefault();e.stopImmediatePropagation();return false;}
},true);

// Override window.open
var oo=window.open;
window.open=function(u,n,f){
  if(!n||n==='_blank'||n==='_top'||n==='_parent'||n==='blank'||n==='top'||n==='parent')n='_self';
  return oo.call(window,u,'_self',f);
};

// Override history.pushState / replaceState para forçar reload limpo
try{
  var push=history.pushState;
  history.pushState=function(s,t,u){try{return push.call(history,s,t,u);}catch(e){location.reload();}};
}catch(e){}
}catch(e){}})();</script>`;

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/(<head[^>]*>)/i, '$1' + anti);
      } else {
        html = anti + html;
      }

      outBuf = Buffer.from(html, 'utf8');
      respHeaders['content-type'] = 'text/html; charset=utf-8';
    } else if (contentType.includes('text/css')) {
      let css = rawBuf.toString('utf8');
      css = css.replace(new RegExp('https?://' + TARGET_HOST.replace(/\./g, '\\.'), 'g'), '');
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
