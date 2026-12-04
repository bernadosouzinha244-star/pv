// ============================================================
//  Proxy serverless Vercel — versão anti-navegação
//  Impede que cliques dentro do iframe abram nova aba ou saiam
// ============================================================

const TARGET      = 'https://blog-crypto.havaianabrasiloficial.workers.dev/store/apps?hl=pt_BR ';
const TARGET_HOST = new URL(TARGET).host;
const TARGET_ESC  = TARGET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = async function handler(req, res) {
  try {
    // ---------- 1. URL de destino ----------
    const targetPath  = String(req.query.__p || '').replace(/^\/+/, '');
    const targetQuery = { ...req.query };
    delete targetQuery.__p;
    const qs = new URLSearchParams(targetQuery).toString();
    const targetUrl = TARGET + '/' + targetPath + (qs ? '?' + qs : '');

    // ---------- 2. Headers do fetch ----------
    const fetchHeaders = {};
    ['accept','accept-language','user-agent','authorization','content-type'].forEach(h => {
      if (req.headers[h]) fetchHeaders[h] = req.headers[h];
    });
    fetchHeaders['host']    = TARGET_HOST;
    fetchHeaders['referer'] = TARGET;
    if (req.headers.cookie) fetchHeaders.cookie = req.headers.cookie;

    // ---------- 3. Fetch ----------
    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') body = req;

    const response = await fetch(targetUrl, {
      method:   req.method,
      headers:  fetchHeaders,
      body,
      redirect: 'manual',
    });

    // ---------- 4. Redirects ----------
    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (loc) {
        let abs;
        try { abs = new URL(loc, TARGET); } catch { abs = null; }

        // Redirect externo → BLOQUEIA (evita sair pra Google Play, etc.)
        if (!abs || abs.host !== TARGET_HOST) {
          res.statusCode = 403;
          res.setHeader('content-type', 'text/plain; charset=utf-8');
          res.end('Redirect externo bloqueado: ' + loc);
          return;
        }

        // Redirect interno → reescreve pro proxy
        res.statusCode = response.status;
        res.setHeader('location', '/proxy' + abs.pathname + abs.search);
        res.end();
        return;
      }
    }

    // ---------- 5. Headers de resposta ----------
    const respHeaders = {};
    response.headers.forEach((value, key) => {
      const k = key.toLowerCase();
      if ([
        'x-frame-options',
        'content-security-policy',
        'content-security-policy-report-only',
        'content-length',
        'content-encoding',
        'transfer-encoding',
        'connection',
        'set-cookie',
      ].includes(k)) return;
      respHeaders[key] = value;
    });
    respHeaders['access-control-allow-origin'] = '*';

    // Cookies (remove Domain= pra funcionar no proxy)
    const setCookies = response.headers.getSetCookie
      ? response.headers.getSetCookie()
      : [];
    if (setCookies.length) {
      respHeaders['set-cookie'] = setCookies.map(c =>
        c.replace(/;\s*domain=[^;]+/gi, '').replace(/;\s*secure/gi, '')
      );
    }

    // ---------- 6. Corpo ----------
    const contentType = response.headers.get('content-type') || '';
    const rawBuf = Buffer.from(await response.arrayBuffer());
    let outBuf = rawBuf;

    if (contentType.includes('text/html')) {
      let html = rawBuf.toString('utf8');

      // URLs absolutas do destino → proxy
      html = html.replace(new RegExp(TARGET_ESC, 'g'), '');
      html = html.replace(new RegExp('https?://' + TARGET_HOST.replace(/\./g, '\\.'), 'g'), '');

      // _blank / _top / _parent → _self no HTML estático
      html = html.replace(
        /(\starget\s*=\s*["'])(_blank|_top|_parent|blank|top|parent)(["'])/gi,
        '$1_self$3'
      );

      // Script anti-navegação (roda antes de qualquer script do site)
      const anti = `<script>(function(){try{
var fix=function(root){var R=root||document;
  var els=R.querySelectorAll('a[target],area[target],form[target]');
  for(var i=0;i<els.length;i++){var t=els[i].target;
    if(t==='_blank'||t==='_top'||t==='_parent'||t==='blank'||t==='top'||t==='parent')els[i].target='_self';}
  var bs=R.querySelectorAll('base[target]');
  for(var j=0;j<bs.length;j++)bs[j].target='_self';
};
fix();
if(window.MutationObserver)new MutationObserver(function(ms){
  for(var i=0;i<ms.length;i++){var an=ms[i].addedNodes;
    for(var k=0;k<an.length;k++){var n=an[k];
      if(n.nodeType===1){
        if(n.tagName==='A'||n.tagName==='AREA'||n.tagName==='FORM'||n.tagName==='BASE'){
          var t=n.target;
          if(t==='_blank'||t==='_top'||t==='_parent'||t==='blank'||t==='top'||t==='parent')n.target='_self';}
        if(n.querySelectorAll)fix(n);}}}
}).observe(document.documentElement,{childList:true,subtree:true});
var oo=window.open;
window.open=function(u,n,f){
  if(!n||n==='_blank'||n==='_top'||n==='_parent'||n==='blank'||n==='top'||n==='parent'){
    try{if(u)window.location.href=u;}catch(e){}
    return null;
  }
  return oo.call(window,u,'_self',f);
};
document.addEventListener('click',function(e){var el=e.target;
  while(el&&el!==document){if(el.tagName==='A'||el.tagName==='AREA'){
    if(el.target&&(el.target==='_blank'||el.target==='_top'||el.target==='_parent'))el.target='_self';
    break;}el=el.parentElement;}},true);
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
      const escHost = TARGET_HOST.replace(/\./g, '\\.');
      css = css.replace(new RegExp('https?://' + escHost, 'g'), '');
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
