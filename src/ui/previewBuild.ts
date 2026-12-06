/* ============================================================
   Live Preview assembler.
   Turns the workspace into one srcdoc for a sandboxed iframe:
   • local <link rel=stylesheet> → <style>; classic local <script src> → inline
   • ES-module graphs (type="module", .ts/.tsx/.jsx, Vite-style /src/main.tsx)
     are bundled INSIDE the iframe by a tiny loader: each module is compiled
     (Babel standalone, only when TS/JSX is present), its relative imports are
     rewritten to blob: URLs, bare imports go to esm.sh (versions pinned from
     package.json when present), and CSS / JSON imports work.
   • every classic <script> (inlined local files, inline code, CDN libraries)
     is hoisted to the very end of <body>, in document order, so code that
     grabs #canvas / #root at top level always finds the parsed DOM — an
     inlined `<script src="game.js" defer>` left in <head> would otherwise
     run immediately (defer is ignored on inline scripts) and crash on null.
   • a localStorage/sessionStorage shim persists through postMessage, because
     the iframe deliberately has NO allow-same-origin: with it, AI-generated
     preview code could read Spark Studio's own storage (your API keys).
   • the parent forwards game keys (arrows, WASD, Space, Enter, R) into the
     frame until it has real focus, so the first key press already works.
   ============================================================ */

import type { Files } from "@/core/workspace/vfs";

/** per-session key prefix for the preview's persisted localStorage */
export const PREVIEW_STORAGE_KEY = "spark.v2.previewStorage";
export const previewStorageKey = (sessionId: string) => `${PREVIEW_STORAGE_KEY}.${sessionId}`;
const BABEL = "https://cdn.jsdelivr.net/npm/@babel/standalone@7.26.4/babel.min.js";
const DEFAULT_VERSIONS: Record<string, string> = { react: "19.2.0", "react-dom": "19.2.0" };

/** the HTML file the preview renders, if any */
export function previewEntry(files: Files): string | null {
  if (files["index.html"]) return "index.html";
  const paths = Object.keys(files);
  return paths.find((p) => p.endsWith("/index.html")) ?? paths.find((p) => /\.html?$/i.test(p)) ?? null;
}

const MODULE_EXT = /\.(m?js|jsx|ts|tsx|css|json)$/i;
const NEEDS_TRANSPILE = /\.(jsx|ts|tsx)$/i;
const looksLikeJsx = (src: string) => /(return|=>|\()\s*<[A-Za-z>]/.test(src);
const hasModuleSyntax = (src: string) => /^\s*(import|export)\s/m.test(src);

export function readPreviewStorage(key: string): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function packageVersions(files: Files): Record<string, string> {
  const out = { ...DEFAULT_VERSIONS };
  try {
    const pkg = JSON.parse(files["package.json"]?.content ?? "{}");
    for (const [name, ver] of Object.entries({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) })) {
      const clean = String(ver).replace(/^[\^~>=<\s]+/, "").split(/\s/)[0];
      if (/^\d/.test(clean)) out[name] = clean;
    }
  } catch {
    /* no / invalid package.json */
  }
  return out;
}

/* in-frame screenshot: inline computed styles into a DOM clone → SVG <foreignObject> → canvas.
   Everything happens inside the sandboxed preview (no nested frames, no network), so it works
   without allow-same-origin. Web fonts and cross-origin images may fall back. */
const SNAP_JS = String.raw`function snap(cb){try{
var W=innerWidth,H=innerHeight,root=document.documentElement;
var INH=/^(color|font|line-height|letter-spacing|word-spacing|text-(align|indent|transform|shadow|rendering)|white-space|visibility|cursor|direction|list-style|quotes|tab-size|writing-mode|-webkit-text|-webkit-font|caret-color|border-collapse|border-spacing|empty-cells|caption-side|hyphens|overflow-wrap|word-break|orphans|widows)/;
var base=document.createElement("div");base.setAttribute("style","all:initial;position:absolute;left:-99999px;top:0;visibility:hidden");(document.body||root).appendChild(base);
var defs={};function def(tag){if(defs[tag])return defs[tag];var el=document.createElementNS(root.namespaceURI||"http://www.w3.org/1999/xhtml",tag.toLowerCase());base.appendChild(el);var cs=getComputedStyle(el),o={};for(var k=0;k<cs.length;k++)o[cs[k]]=cs.getPropertyValue(cs[k]);return defs[tag]=o}
var src=[root].concat([].slice.call(root.querySelectorAll("*")));var clone=root.cloneNode(true);var dst=[clone].concat([].slice.call(clone.querySelectorAll("*")));
var bodyBg="";var MAX=3000;
for(var i=0;i<src.length&&i<dst.length;i++){var s=src[i],d=dst[i],tag=s.tagName;
if(s===base||/^(SCRIPT|NOSCRIPT|STYLE|LINK|META|TEMPLATE)$/i.test(tag)){if(d.parentNode)d.parentNode.removeChild(d);continue}
if(i>MAX)continue;
var cs=getComputedStyle(s),pcs=s.parentElement?getComputedStyle(s.parentElement):null,dv=s.namespaceURI==="http://www.w3.org/1999/xhtml"?def(tag):{},css="";
for(var k=0;k<cs.length;k++){var p=cs[k];if(p.charAt(0)==="-"&&p.charAt(1)==="-")continue;var v=cs.getPropertyValue(p);if(INH.test(p)&&pcs&&s!==root){if(pcs.getPropertyValue(p)===v)continue}else if(dv[p]===v)continue;css+=p+":"+v+";"}
if(s===root||s===document.body){css+="margin:"+cs.margin+";"}
d.setAttribute("style",css);
if(s===document.body)bodyBg=cs.backgroundColor;
if(tag==="CANVAS"){try{var im=document.createElement("img");im.setAttribute("src",s.toDataURL());im.setAttribute("style",css+"width:"+s.getBoundingClientRect().width+"px;height:"+s.getBoundingClientRect().height+"px");d.parentNode.replaceChild(im,d)}catch(_){}}
else if(tag==="IMG"){try{if(s.complete&&s.naturalWidth){var c=document.createElement("canvas");c.width=s.naturalWidth;c.height=s.naturalHeight;c.getContext("2d").drawImage(s,0,0);d.setAttribute("src",c.toDataURL());d.removeAttribute("srcset")}else d.removeAttribute("src")}catch(_){d.removeAttribute("src");d.removeAttribute("srcset")}}
else if(tag==="INPUT"){d.setAttribute("value",s.value);if(s.checked)d.setAttribute("checked","")}
else if(tag==="TEXTAREA"){d.textContent=s.value}
else if(tag==="SELECT"){var o=d.options&&d.options[s.selectedIndex];if(o)o.setAttribute("selected","")}
else if(tag==="IFRAME"||tag==="VIDEO"||tag==="OBJECT"||tag==="EMBED"){d.removeAttribute("src")}}
base.parentNode.removeChild(base);
var rootBg=getComputedStyle(root).backgroundColor;var bg=rootBg&&rootBg!=="rgba(0, 0, 0, 0)"?rootBg:(bodyBg&&bodyBg!=="rgba(0, 0, 0, 0)"?bodyBg:"#ffffff");
var dw=Math.max(W,root.scrollWidth),dh=Math.max(H,root.scrollHeight);
var xml=new XMLSerializer().serializeToString(clone);
var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'"><foreignObject x="'+(-scrollX)+'" y="'+(-scrollY)+'" width="'+dw+'" height="'+dh+'">'+xml+'</foreignObject></svg>';
var img=new Image();var t=setTimeout(function(){cb("snapshot timed out")},8000);
img.onload=function(){clearTimeout(t);try{var c=document.createElement("canvas");c.width=W;c.height=H;var x=c.getContext("2d");x.fillStyle=bg;x.fillRect(0,0,W,H);x.drawImage(img,0,0);cb(null,c.toDataURL("image/jpeg",0.82))}catch(e){cb(e.message||String(e))}};
img.onerror=function(){clearTimeout(t);cb("the page couldn't be rasterized")};
img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
}catch(e){cb(e.message||String(e))}}`;

/** script injected first: storage shim, focus handling, console bridge, error overlay */
export function bootScript(storage: Record<string, string>, { overlay = true } = {}): string {
  return `<script>(function(){
var data=${JSON.stringify(storage).replace(/</g, "\\u003c")};
function sync(){try{parent.postMessage({__sparkPreviewStorage:true,data:data},"*")}catch(e){}}
function mk(persist,init){var d=init;return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v);if(persist){data=d;sync()}},removeItem:function(k){delete d[String(k)];if(persist){data=d;sync()}},clear:function(){for(var k in d)delete d[k];if(persist){data=d;sync()}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
function install(name,store){try{window[name].getItem("__probe__")}catch(e){try{Object.defineProperty(window,name,{value:store,configurable:true})}catch(_){}}}
install("localStorage",mk(true,data));install("sessionStorage",mk(false,{}));
if(${overlay})addEventListener("load",function(){try{window.focus()}catch(e){}});
addEventListener("pointerdown",function(){try{window.focus()}catch(e){}},true);
window.__sparkShowError=function(msg){var el=document.getElementById("__spark_err");if(!el){el=document.createElement("pre");el.id="__spark_err";el.style.cssText="position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;max-height:45vh;overflow:auto;margin:0;padding:12px 14px;border-radius:10px;background:#1b0d0d;color:#fecaca;border:1px solid #7f1d1d;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap";(document.body||document.documentElement).appendChild(el)}el.textContent=String(msg)};
if(${overlay})addEventListener("error",function(e){if(e.message)window.__sparkShowError(e.message+(e.filename?"\\n  at "+e.filename+":"+e.lineno:""))});
if(${overlay})addEventListener("unhandledrejection",function(e){window.__sparkShowError("Unhandled promise rejection: "+(e.reason&&e.reason.stack||e.reason))});
var logs=window.__sparkLogs=[];function ser(v){if(typeof v==="string")return v;if(v instanceof Error)return v.stack||(v.name+": "+v.message);try{var s=JSON.stringify(v);return s===undefined?String(v):s}catch(_){return String(v)}}
function report(level,text,err){text=String(text).slice(0,2000);var item={level:level,text:text,at:Math.round(performance.now())};if(err)item.err=err;if(logs.length<400)logs.push(item);try{parent.postMessage({__sparkConsole:true,item:item},"*")}catch(_){}}
["log","info","warn","error","debug"].forEach(function(l){var orig=console[l];console[l]=function(){try{report(l,Array.prototype.map.call(arguments,ser).join(" "))}catch(_){}return orig.apply(console,arguments)}});
addEventListener("error",function(e){if(e.message)report("error","Uncaught "+e.message+(e.filename?" ("+String(e.filename).replace(/^.*spark-preview\\//,"")+":"+e.lineno+(e.colno?":"+e.colno:"")+")":""),{kind:"runtime",msg:"Uncaught "+e.message,file:e.filename,line:e.lineno,col:e.colno})});
addEventListener("unhandledrejection",function(e){var t=ser(e.reason),m=/((?:preview|https?|blob):[^\\s()]+?):(\\d+):(\\d+)/.exec(t)||[];report("error","Unhandled promise rejection: "+t,{kind:"runtime",msg:"Unhandled promise rejection: "+t.split("\\n")[0],file:m[1],line:+m[2]||0,col:+m[3]||0})});
addEventListener("error",function(e){var t=e.target;if(!t||t===window||!t.tagName)return;var u=t.currentSrc||t.src||t.href;if(u)report("error","Could not load <"+t.tagName.toLowerCase()+"> "+u,{kind:"resource",msg:"Could not load <"+t.tagName.toLowerCase()+">",file:String(u)})},true);
function metrics(){var vw=innerWidth,vh=innerHeight,out=[],els=document.body?document.body.querySelectorAll("*"):[];for(var i=0;i<els.length&&out.length<70;i++){var el=els[i];if(/^(SCRIPT|STYLE|LINK|META|TITLE|BR|NOSCRIPT)$/.test(el.tagName)||el.id==="__spark_err")continue;var r=el.getBoundingClientRect();if(r.width<4||r.height<4||r.bottom<0||r.right<0||r.top>vh||r.left>vw)continue;var cs=getComputedStyle(el);if(cs.visibility==="hidden"||cs.display==="none"||+cs.opacity===0)continue;var own="";for(var c=el.firstChild;c;c=c.nextSibling)if(c.nodeType===3)own+=c.textContent;own=own.replace(/\\s+/g," ").trim().slice(0,60);var name=el.tagName.toLowerCase()+(el.id?"#"+el.id:"")+(typeof el.className==="string"&&el.className.trim()?"."+el.className.trim().split(/\\s+/).slice(0,2).join("."):"");var line=name+" @"+Math.round(r.left)+","+Math.round(r.top)+" "+Math.round(r.width)+"x"+Math.round(r.height);if(cs.backgroundColor&&cs.backgroundColor!=="rgba(0, 0, 0, 0)")line+=" bg "+cs.backgroundColor;if(own)line+=" color "+cs.color+" "+cs.fontSize+' "'+own+'"';if(el.tagName==="CANVAS")line+=" canvas "+el.width+"x"+el.height+" "+canvasState(el);out.push(line)}
var bodyBg=document.body?getComputedStyle(document.body).backgroundColor:"";return "title: "+document.title+"\\nviewport: "+vw+"x"+vh+", document "+document.documentElement.scrollWidth+"x"+document.documentElement.scrollHeight+"\\nbody background: "+bodyBg+"\\nvisible elements ("+out.length+"):\\n"+out.join("\\n")}
function canvasState(cv){try{var t=document.createElement("canvas");t.width=24;t.height=24;var x=t.getContext("2d");x.drawImage(cv,0,0,24,24);var d=x.getImageData(0,0,24,24).data,seen={},n=0;for(var i=0;i<d.length;i+=4){var k=d[i]+","+d[i+1]+","+d[i+2]+","+d[i+3];if(!seen[k]){seen[k]=1;n++}}return n<=1?"(appears blank / single color)":"("+n+" distinct colors in a 24x24 sample — has content)"}catch(e){return "(unreadable: "+e.message+")"}}
addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||!d.__sparkCapture)return;var id=d.id;function done(r){r.__sparkCaptureResult=true;r.id=id;try{parent.postMessage(r,"*")}catch(_){}}
var m="";try{m=metrics()}catch(err){m="metrics failed: "+err.message}
if(!d.image)return done({metrics:m});
snap(function(er,url){done(er?{metrics:m,error:"capture failed: "+er}:{metrics:m,dataUrl:url})})});
${SNAP_JS}
addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||!d.__sparkKey)return;var a=document.activeElement;var t=a&&a!==document.documentElement?a:(document.body||document);var ev=new KeyboardEvent(d.type,{key:d.key,code:d.code,location:d.location||0,repeat:!!d.repeat,shiftKey:!!d.shiftKey,bubbles:true,cancelable:true,composed:true});try{Object.defineProperty(ev,"keyCode",{get:function(){return d.keyCode}});Object.defineProperty(ev,"which",{get:function(){return d.keyCode}})}catch(_){}t.dispatchEvent(ev);if(d.type==="keydown"){try{window.focus()}catch(_){}}});
})();</script>`;
}

/** the in-iframe module bundler */
function loaderScript(files: Record<string, string>, entries: string[], versions: Record<string, string>, transpile: boolean): string {
  const payload = JSON.stringify({ files, entries, versions, transpile, babel: BABEL }).replace(/</g, "\\u003c");
  return `<script>(async function(){
var P=${payload};
function load(src){return new Promise(function(res,rej){var s=document.createElement("script");s.src=src;s.onload=res;s.onerror=function(){rej(new Error("Could not load "+src))};document.head.appendChild(s)})}
function dirOf(p){var i=p.lastIndexOf("/");return i<0?"":p.slice(0,i+1)}
function norm(p){var out=[];p.split("/").forEach(function(s){if(!s||s===".")return;if(s==="..")out.pop();else out.push(s)});return out.join("/")}
var EXT=["",".ts",".tsx",".js",".jsx",".mjs",".json",".css","/index.ts","/index.tsx","/index.js","/index.jsx"];
function resolve(from,spec){var base=spec.charAt(0)==="/"?spec.slice(1):norm(dirOf(from)+spec);for(var i=0;i<EXT.length;i++){var c=norm(base+EXT[i]);if(Object.prototype.hasOwnProperty.call(P.files,c))return c}return null}
function bare(spec){var m=spec.match(/^(@[^/]+\\/[^/]+|[^/]+)(\\/.*)?$/);if(!m)return spec;var name=m[1],sub=m[2]||"",v=P.versions[name];var deps="react@"+(P.versions.react||"19.2.0")+",react-dom@"+(P.versions["react-dom"]||"19.2.0");return "https://esm.sh/"+name+(v?"@"+v:"")+sub+(name==="react"?"":"?deps="+deps)}
var cache={},building={};
function rewrite(code,from){return code.replace(/(\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\bexport\\s*\\*\\s*from\\s*)(["'])([^"'\\n]+)\\2/g,function(all,pre,q,spec){if(/^(https?:|data:|blob:)/.test(spec))return all;if(spec.charAt(0)==="."||spec.charAt(0)==="/"){var r=resolve(from,spec);if(!r)throw new Error('Cannot resolve "'+spec+'" from '+from);return pre+q+build(r)+q}return pre+q+bare(spec)+q})}
function build(path){if(cache[path])return cache[path];if(building[path])throw new Error("Circular import involving "+path);building[path]=1;var src=P.files[path],code;
if(/\\.css$/i.test(path)){code="var s=document.createElement('style');s.setAttribute('data-src',"+JSON.stringify(path)+");s.textContent="+JSON.stringify(src)+";document.head.appendChild(s);export default "+JSON.stringify(src)+";"}
else if(/\\.json$/i.test(path)){code="export default "+src+";"}
else{code=src;if(P.transpile&&window.Babel&&(/\\.(jsx|ts|tsx)$/i.test(path)||/(return|=>|\\()\\s*<[A-Za-z>]/.test(src))){code=Babel.transform(src,{filename:path,sourceType:"module",presets:[["typescript",{isTSX:true,allExtensions:true}],["react",{runtime:"automatic"}]]}).code}code=rewrite(code,path)+"\\n//# sourceURL=spark-preview/"+path}
var url=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));cache[path]=url;delete building[path];return url}
try{if(P.transpile)await load(P.babel);for(var i=0;i<P.entries.length;i++){await import(build(P.entries[i]))}}
catch(e){console.error(e);window.__sparkShowError("Preview build error: "+(e&&e.message||e))}
})();</script>`;
}

/** script types the browser executes as classic scripts */
function isClassicScript(attrs: string): boolean {
  const type = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1]?.toLowerCase() ?? "";
  return type === "" || type === "text/javascript" || type === "application/javascript" || type === "text/ecmascript";
}

/** move every classic <script> to the end of <body>, keeping their relative order */
function hoistClassicScripts(html: string): string {
  const moved: string[] = [];
  const out = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs: string) => {
    if (!isClassicScript(attrs)) return tag;
    moved.push(tag);
    return "";
  });
  if (!moved.length) return html;
  const tail = "\n" + moved.join("\n") + "\n";
  const i = out.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i);
  return i >= 0 ? out.slice(0, i) + tail + out.slice(i) : out + tail;
}

/** assemble the srcdoc; null when there is no HTML entry */
export function buildPreview(files: Files, storageKey: string = PREVIEW_STORAGE_KEY): string | null {
  const entry = previewEntry(files);
  if (!entry) return null;
  const base = entry.includes("/") ? entry.slice(0, entry.lastIndexOf("/") + 1) : "";
  const resolveRef = (ref: string) => {
    const clean = ref.split(/[?#]/)[0];
    const candidates = clean.startsWith("/") ? [clean.slice(1)] : [base + clean.replace(/^\.\//, ""), clean.replace(/^\.\//, "")];
    return candidates.find((c) => files[c]) ?? null;
  };

  let html = files[entry].content;
  const moduleEntries: string[] = [];
  const virtual: Record<string, string> = {};
  let transpile = false;

  // stylesheets
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel=["']?stylesheet/i.test(tag)) return tag;
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    const p = href ? resolveRef(href) : null;
    return p ? `<style data-src="${p}">\n${files[p].content}\n</style>` : tag;
  });

  // scripts with a local src
  html = html.replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, pre: string, src: string, post: string) => {
    const p = resolveRef(src);
    if (!p) return tag;
    const attrs = `${pre} ${post}`;
    const body = files[p].content;
    const isModule = /type=["']?module/i.test(attrs) || NEEDS_TRANSPILE.test(p) || hasModuleSyntax(body);
    if (isModule) {
      moduleEntries.push(p);
      if (NEEDS_TRANSPILE.test(p)) transpile = true;
      return `<!-- module ${p} (bundled by Spark preview) -->`;
    }
    const clean = attrs.replace(/\s+/g, " ").trim();
    return `<script ${clean} data-src="${p}">\n${body.replace(/<\/script>/gi, "<\\/script>")}\n</script>`;
  });

  // inline module scripts that import local files
  let inlineN = 0;
  html = html.replace(/<script\b([^>]*type=["']module["'][^>]*)>([\s\S]*?)<\/script>/gi, (tag, _attrs: string, body: string) => {
    if (!/\bimport\b/.test(body)) return tag;
    const name = `${base}__inline_${++inlineN}.js`;
    virtual[name] = body;
    moduleEntries.push(name);
    if (looksLikeJsx(body)) transpile = true;
    return `<!-- inline module (bundled by Spark preview) -->`;
  });
  // classic text/babel scripts (CDN React demos) still need Babel
  const textBabel = /type=["']text\/babel["']/i.test(html);

  // classic scripts run only after the whole DOM exists (canvas / #app / buttons)
  html = hoistClassicScripts(html);

  const head: string[] = [bootScript(readPreviewStorage(storageKey))];
  if (textBabel) head.push(`<script src="${BABEL}"></script>`);
  if (moduleEntries.length) {
    const moduleFiles: Record<string, string> = { ...virtual };
    for (const [p, f] of Object.entries(files)) {
      if (MODULE_EXT.test(p) && !p.startsWith("node_modules/")) {
        moduleFiles[p] = f.content;
        if (/\.(jsx|tsx|ts)$/i.test(p) || (/\.m?js$/i.test(p) && looksLikeJsx(f.content))) transpile = true;
      }
    }
    // loader runs after the body exists (mount points like #root)
    const loader = loaderScript(moduleFiles, moduleEntries, packageVersions(files), transpile);
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${loader}</body>`) : html + loader;
  }

  const injected = head.join("");
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (h) => `${h}${injected}`);
  else if (/<html[^>]*>/i.test(html)) html = html.replace(/<html[^>]*>/i, (h) => `${h}<head>${injected}</head>`);
  else html = injected + html;
  return html;
}
