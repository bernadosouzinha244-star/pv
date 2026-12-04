// ============================================================
//  Proxy serverless para Vercel
//  - Remove X-Frame-Options / CSP que bloqueiam iframe
//  - Reescreve URLs (HTML, CSS, srcset) para /proxy/...
//  - Injeta script anti "top-navigation" (frame-busting)
//  - Repassa cookies e redirects
// ============================================================

const TARGET       = 'https://blog-crypto.havaianabrasiloficial.workers.dev/store/apps?hl=pt_BR'; // <-- troque se necessário
const TARGET_HOST  = new URL(TARGET).host;
const TARGET_ESC   = TARGET_HOST.replace(/\./g, '\\.');

module.exports = async function handler(req, res) {
  try {
    // --- 1. Reconstrói a URL de destino ------------------------
    const targetPath = String(req.query.__p || '').replace(/^\/+/, '');
    const targetQuery = { ...req.query };
    delete targetQuery.__p;
    const qs = new URLSearchParams(targetQuery).toString();
    const targetUrl = TARGET + '/' + targetPath + (qs ? '?' + qs : '');

    // --- 2. Prepara headers -------------------------------------
    const fetchHeaders = {};
    ['accept', 'accept-language', 'user-agent', 'authorization', 'content-type'].forEach(h => {
      if (req.headers[h]) fetchHeaders[h] = req.headers[h];
    });
    fetchHeaders['host']    = TARGET_HOST;
    fetchHeaders['referer'] = TARGET;
    if (req.headers.cookie) fetchHeaders.cookie = req.headers.cookie;

    // --- 3. Faz o fetch -----------------------------------------
    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') body = req;

    const response = await fetch(targetUrl, {
      method:   req.method,
      headers:  fetchHeaders,
      body,
      redirect: 'manual',
    });

    // --- 4. Reencaminha redirects para o proxy -----------------
    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (loc) {
        const locUrl = new URL(loc, TARGET);
        res.statusCode = response.status;
        res.setHeader('location', '/proxy' + locUrl.pathname + locUrl.search);
        res.end();
        return;
      }
    }

    // --- 5. Copia headers (removendo os que bloqueiam) ----------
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
        'set-cookie',      // tratado abaixo
      ].includes(k)) return;
      respHeaders[key] = value;
    });

    // --- 6. Cookies (remove Domain= para funcionar no proxy) ----
    const setCookies = response.headers.getSetCookie
      ? response.headers.getSetCookie()
      : [];
    if (setCookies.length) {
      respHeaders['set-cookie'] = setCookies.map(c =>
        c.replace(/;\s*domain=[^;]+/gi, '').replace(/;\s*secure/gi, '')
      );
    }

    // --- 7. Corpo da resposta ----------------------------------
    const contentType = response.headers.get('content-type') || '';
    const rawBuf = Buffer.from(await response.arrayBuffer());
    let outBuf = rawBuf;

    if (contentType.includes('text/html')) {
      let html = rawBuf.toString('utf8');
      html = rewriteHtml(html);
      outBuf = Buffer.from(html, 'utf8');
    } else if (contentType.includes('text/css')) {
      let css = rawBuf.toString('utf8');
      css = css.replace(new RegExp(`https?://${TARGET_ESC}`, 'g'), '');
      css = css.replace(/url\(\s*(["']?)\//g, 'url($1/proxy/');
      outBuf = Buffer.from(css, 'utf8');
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

// ============================================================
//  Reescrita do HTML
// ============================================================
function rewriteHtml(html) {
  // URLs absolutas do domínio de destino → /proxy
  html = html.replace(new RegExp(`https?://${TARGET_ESC}`, 'g'), '/proxy');
  html = html.replace(new RegExp(`//${TARGET_ESC}`, 'g'), '/proxy');

  // URLs raiz-relativas em atributos (src, href, action, poster, data-src)
  html = html.replace(
    /(\s(?:src|href|action|poster|data-src)\s*=\s*["'])\/(?!\/)/gi,
    '$1/proxy/'
  );

  // srcset / data-srcset
  html = html.replace(
    /(\s(?:srcset|data-srcset)\s*=\s*["'])([^"']+)/gi,
    (m, prefix, val) =>
      prefix + val.split(',').map(part =>
        part
          .replace(/(^|\s)\/(?!\/)/, '$1/proxy/')
          .replace(new RegExp(`https?://${TARGET_ESC}`, 'g'), '/proxy')
      ).join(',')
  );

  // Injeta anti-navigation o mais cedo possível
  const antiNav = `<script>(function(){try{
var fixBase=function(){var b=document.querySelector('base[target]');if(b)b.removeAttribute('target');};
fixBase();
if(window.MutationObserver)new MutationObserver(fixBase).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['target']});
var oo=window.open;window.open=function(u,n,f){if(!n||n==='_top'||n==='_parent')n='_self';return oo.call(window,u,n,f);};
document.addEventListener('click',function(e){var a=e.target;while(a&&a.tagName!=='A')a=a.parentElement;if(a&&(a.target==='_top'||a.target==='_parent'))a.target='_self';},true);
}catch(e){}})();</script>`;

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/(<head[^>]*>)/i, '$1' + antiNav);
  } else {
    html = antiNav + html;
  }

  return html;
}
