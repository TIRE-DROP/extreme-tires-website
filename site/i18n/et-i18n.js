/* Dec 25 2026: site languages for South Florida. English and Spanish stay on the site's own switch (et_lang);
   Kreyòl Ayisyen (ht), Português (pt) and Français (fr) are laid over the English page from a word list
   (<lang>.js beside this file, keyed by a hash of the English line). Spanish also uses a list for lines the page itself only has in English.
   Choice is kept in localStorage et_xlang. Anything not in the list stays in English. */
(function(){
"use strict";
if(window.ETI18n)return;
var X={ht:'Kreyòl Ayisyen',pt:'Português',fr:'Français'},NAMES={en:'English',es:'Español',ht:X.ht,pt:X.pt,fr:X.fr},EN={es:'Spanish',ht:'Haitian Creole',pt:'Portuguese',fr:'French'};
var me=document.currentScript&&document.currentScript.src||'',U={};['ht','pt','fr','es'].forEach(function(l){U[l]=(window.__etI18nBase||me.replace(/[^\/]*$/,''))+l+'.js'+(me.split('?')[1]?'?'+me.split('?')[1]:'')});
var dict=null,cur='en',D=document,LET=/[A-Za-z]/;
var INL={A:1,B:1,STRONG:1,EM:1,I:1,SPAN:1,SMALL:1,U:1,BR:1,MARK:1,ABBR:1,SUP:1,S:1,DEL:1};
var SKIPT={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,TEXTAREA:1,IFRAME:1,CODE:1,CANVAS:1};
var SKIPQ='svg,[translate="no"],[data-no-i18n],.et-langsel,.et-hlang,.sl-lang,.rb-lang,.etf-lang,.go-lang,.etf-name,.etf-brand,.etf-qv-title,.gr-text,.et-gr-text,.et-lang-es';
var ATTR=['placeholder','aria-label','title','alt'];
function ls(k,v){try{if(v===undefined){var s=localStorage.getItem(k);try{return JSON.parse(s)}catch(_){return s}}if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,JSON.stringify(v))}catch(_){}return null}
function base(){var l=ls('et_lang');return l==='es'||l==='en'?l:(/^es/i.test(navigator.language||'')?'es':'en')}
function get(){var x=ls('et_xlang');return X[x]?x:base()}

/* ---- keys: numbers become {0} {1}, so one entry covers every price, date and count ---- */
var NUM=/\d+(?:[.,:\/]\d+)*/g;
function mk(s){var n=[];s=s.replace(/\s+/g,' ').trim().replace(NUM,function(m){n.push(m);return '{'+(n.length-1)+'}'});return {k:s,n:n}}
function fill(t,n){return t.replace(/\{(\d+)\}/g,function(m,i){return n[i]===undefined?'':n[i]})}
function hash(s){for(var x=2166136261,i=0;i<s.length;i++){x^=s.charCodeAt(i);x=Math.imul(x,16777619)}return (x>>>0).toString(36)}
function look(k){if(!dict)return null;var h=hash(k);if(Object.prototype.hasOwnProperty.call(dict,h))return dict[h];
  if(k.length>120||k.indexOf('<')>=0)return null;var P=dict['*']||[];
  for(var i=0;i<P.length;i++){var a=P[i][0].split('*');if(k.length>a[0].length+a[1].length&&k.slice(0,a[0].length)===a[0]&&(!a[1]||k.slice(-a[1].length)===a[1])){var mid=k.slice(a[0].length,a[1].length?-a[1].length:undefined);if(a[1].charAt(0)==='.'||(mid.split(' ').length<6&&mid.split(' ').every(function(w){return /^[A-Z{&(\/]/.test(w)})))return P[i][1].replace('*',function(){return mid})}}
  return null}

/* ---- one sentence with links or bold inside is one unit: "Call <0>us</0> today" ---- */
function inlineOnly(e,d){if(d>3)return false;for(var c=e.firstChild;c;c=c.nextSibling){if(c.nodeType===1){if(!INL[c.tagName]||c.hasAttribute('data-es')||c.id||c.matches(SKIPQ)||!inlineOnly(c,d+1))return false}else if(c.nodeType!==3&&c.nodeType!==8)return false}return true}
function unit(e){var t=0,k=0;for(var c=e.firstChild;c;c=c.nextSibling){if(c.nodeType===3){if(LET.test(c.nodeValue))t=1}else if(c.nodeType===1)k=1}return !!(t&&k)&&e.textContent.length<=900&&inlineOnly(e,0)}
function ser(e,els){var s='';for(var c=e.firstChild;c;c=c.nextSibling){if(c.nodeType===3)s+=c.nodeValue.replace(/</g,'‹');else if(c.nodeType===1){var i=els.length;els.push(c);s+=c.tagName==='BR'?'<'+i+'/>':'<'+i+'>'+ser(c,els)+'</'+i+'>'}}return s}
/* tag numbers must survive the number rule, so they are written as letters: <a> <b> ... */
function tagk(s){return s.replace(/<(\/?)(\d+)(\/?)>/g,function(m,a,i,b){return '<'+a+String.fromCharCode(97+ +i)+b+'>'})}
function ukey(e){var els=[],m=mk(tagk(ser(e,els)));m.els=els;return m}
function rebuild(e,t,els){
  var toks=t.split(/(<\/?[a-z]\/?>)/),stack=[e],seen={},frag=[[]];
  for(var i=0;i<toks.length;i++){var x=toks[i],m=/^<(\/?)([a-z])(\/?)>$/.exec(x);
    if(!m){if(x)frag[frag.length-1].push(D.createTextNode(x));continue}
    var ix=m[2].charCodeAt(0)-97,el=els[ix];if(!el)return false;
    if(m[3]){if(seen[ix])return false;seen[ix]=1;frag[frag.length-1].push(el)}
    else if(!m[1]){if(seen[ix])return false;seen[ix]=1;stack.push(el);frag.push([])}
    else{if(stack[stack.length-1]!==el)return false;stack.pop();el.__n=frag.pop();frag[frag.length-1].push(el)}}
  if(stack.length!==1)return false;for(i=0;i<els.length;i++)if(!seen[i])return false;
  var put=function(p,list){while(p.firstChild)p.removeChild(p.firstChild);list.forEach(function(n){p.appendChild(n)})};
  els.forEach(function(el){if(el.__n){put(el,el.__n);delete el.__n}});put(e,frag[0]);return true}

/* ---- walk ---- */
var doneT=new WeakMap(),doneE=new WeakMap(),doneA=new WeakMap(),hits=new WeakMap(),miss=null;
function calm(n){var h=(hits.get(n)||0)+1;hits.set(n,h);return h<=40}  /* another script keeps rewriting it: leave it alone */
function note(m,raw,n){if(miss&&!miss[m.k])miss[m.k]=raw.replace(/\s+/g,' ').trim().slice(0,500)}
function text(n){var v=n.nodeValue;if(!v||!LET.test(v)||doneT.get(n)===v)return;var p=n.parentNode;
  if(p&&p.tagName==='OPTION'&&!p.hasAttribute('value'))p.setAttribute('value',p.value);
  var m=mk(v),t=look(m.k);if(t===null){note(m,v,n);return}if(!calm(n))return;
  v=(/^\s/.test(v)?' ':'')+fill(t,m.n)+(/\s$/.test(v)?' ':'');doneT.set(n,v);if(n.nodeValue!==v)n.nodeValue=v}
function attrs(e){for(var i=0;i<ATTR.length;i++){var a=ATTR[i],v=e.getAttribute(a);if(!v||!LET.test(v))continue;var d=doneA.get(e)||{};if(d[a]===v)continue;var m=mk(v),t=look(m.k);if(t===null){note(m,v,e);continue}if(!calm(e))return;d[a]=fill(t,m.n);doneA.set(e,d);e.setAttribute(a,d[a])}}
function el(e){
  if(SKIPT[e.tagName]){if(e.tagName==='TEXTAREA')attrs(e);return}
  if(e.matches(SKIPQ))return;attrs(e);
  if(e.shadowRoot)root(e.shadowRoot);
  if(e.tagName!=='SELECT'&&unit(e)){var m=ukey(e);if(doneE.get(e)===m.k)return;var t=look(m.k);
    if(t!==null){if(calm(e)&&rebuild(e,fill(t,m.n),m.els)){doneE.set(e,ukey(e).k);each(e,function(n){if(n.nodeType===3)doneT.set(n,n.nodeValue);else if(n.nodeType===1)attrs(n)})}return}
    note(m,tagk(ser(e,[])),e);if(miss)return}
  for(var c=e.firstChild,x;c;c=x){x=c.nextSibling;if(c.nodeType===3)text(c);else if(c.nodeType===1)el(c)}}
function each(e,f){for(var c=e.firstChild;c;c=c.nextSibling){f(c);if(c.nodeType===1)each(c,f)}}
function off(n){var e=n.nodeType===1?n:n.parentElement;return !!(e&&e.closest&&e.closest(SKIPQ))}
var q=[],due=0;
function flush(){due=0;var l=q;q=[];var seen=new Set();l.forEach(function(n){if(seen.has(n)||!n.isConnected)return;seen.add(n);if(off(n))return;
  if(n.nodeType===3){var p=n.parentElement;/* a changed text inside a whole-sentence unit: retry from the unit */
    while(p&&INL[p.tagName]&&p.parentElement&&unit(p.parentElement))p=p.parentElement;if(p&&unit(p))el(p);else text(n)}
  else{var u=n;while(INL[u.tagName]&&u.parentElement&&unit(u.parentElement))u=u.parentElement;el(u)}});
  roots.forEach(function(r){r.o.takeRecords&&r.o.takeRecords()})}
function push(n){q.push(n);if(!due){due=1;(window.queueMicrotask||function(f){Promise.resolve().then(f)})(flush)}}
var roots=[],known=new WeakSet();
function root(r){if(known.has(r))return;known.add(r);
  if(r.host&&X[cur])try{var c0=new CSSStyleSheet();c0.replaceSync('.lg{display:none!important}');r.adoptedStyleSheets=[].concat([].slice.call(r.adoptedStyleSheets),c0)}catch(_){} /* the booking wizard's own EN/ES switch */
  var o=new MutationObserver(function(rs){rs.forEach(function(m){if(m.type==='childList')[].forEach.call(m.addedNodes,function(n){if(n.nodeType===1||n.nodeType===3)push(n)});else if(m.type==='characterData')push(m.target);else if(m.target.nodeType===1&&!off(m.target))attrs(m.target)})});
  roots.push({o:o});for(var c=r.firstChild,x;c;c=x){x=c.nextSibling;if(c.nodeType===1)el(c)}
  o.observe(r,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:ATTR});o.takeRecords()}
function start(){if(D.body)root(D.body);var t=D.title&&mk(D.title.trim()),v=t&&look(t.k);if(v)D.title=fill(v,t.n);show()}
function show(){D.documentElement.classList.remove('et-i18n-wait')}
if(window.Element&&Element.prototype.attachShadow){var as=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){var r=as.call(this,o);if((dict||miss)&&o&&o.mode==='open')setTimeout(function(){root(r)},0);return r}}

/* ---- choose a language ---- */
function set(l){if(!NAMES[l])return;var was=get();if(l===was)return;var over=!!X[was]||!!X[l]||l==='es'||was==='es';
  try{localStorage.setItem('et-lang',l==='es'?'es':'en')}catch(_){}
  ls('et_lang',l==='es'?'es':'en');ls('et_xlang',X[l]?l:null);
  try{window.gtag&&window.gtag('event','language_change',{language:l})}catch(_){}
  if(over)location.reload()}
function selector(cls){var w=D.createElement('label');w.className='et-langsel '+(cls||'');w.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>';
  var s=D.createElement('select');s.setAttribute('aria-label','Language / Idioma / Lang / Idioma / Langue');Object.keys(NAMES).forEach(function(k){var o=D.createElement('option');o.value=k;o.lang=k;o.textContent=NAMES[k];s.appendChild(o)});
  s.value=get();s.addEventListener('change',function(){set(s.value)});w.appendChild(s);return w}
function dark(c){var m=/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c||'');return m?(0.299*m[1]+0.587*m[2]+0.114*m[3])<128:false}
function menus(){
  /* every EN/ES pair on the page becomes the five-language menu */
  [].forEach.call(D.querySelectorAll('.et-hlang,.sl-lang,.rb-lang,.etf-lang,.go-lang'),function(g){if(g.__etl)return;g.__etl=1;var s=selector('in-page');if(g.parentElement&&!dark(getComputedStyle(g.closest('.et-titlerow')&&g.parentElement.querySelector('h1,h2')||g.parentElement).color))s.classList.add('is-light');g.style.setProperty('display','none','important');g.setAttribute('aria-hidden','true');if(g.classList.contains('etf-lang')&&D.querySelector('.et-langsel.in-page'))return;g.insertAdjacentElement('afterend',s)});
  [].forEach.call(D.querySelectorAll('.mn2'),function(m){if(m.__etl)return;m.__etl=1;var a=m.querySelector('.mn2-open')||m.firstElementChild;if(a)a.insertAdjacentElement('afterend',selector('in-menu'))});
  [].forEach.call(D.querySelectorAll('.util .wrap,.xu .xw'),function(m){if(m.__etl)return;m.__etl=1;m.appendChild(selector('in-bar'))});
  [].forEach.call(D.querySelectorAll('.mh .mh-card'),function(m){if(m.__etl)return;m.__etl=1;m.appendChild(selector('in-hero'))})}

var CSS='.et-langsel{display:inline-flex;align-items:center;gap:8px;flex:none;min-height:44px;padding:0 10px;border:2px solid currentColor;border-radius:10px;color:#16171a;background:transparent;box-sizing:border-box}.et-langsel svg{flex:none;pointer-events:none}.et-langsel select{appearance:auto;border:0!important;background:transparent!important;color:inherit!important;font:700 16px/1.2 Inter,Arial,sans-serif!important;height:40px!important;min-height:0!important;width:auto!important;max-width:180px;padding:0!important;margin:0!important;cursor:pointer;box-shadow:none!important;text-transform:none!important;letter-spacing:0!important}.et-langsel select option{color:#16171a;background:#fff}.et-langsel:focus-within{outline:3px solid #e3161b;outline-offset:2px}.et-langsel select:focus{outline:0!important}.et-langsel.is-light{color:#fff}.lp-top .et-langsel{padding:0 6px;gap:5px}.lp-top .et-langsel select{font-size:14px!important;max-width:125px}.et-langsel.in-menu{display:flex;width:100%;margin:12px 0 4px;color:#fff;border-color:#2c2c2f;background:#1a1a1c;min-height:50px}.et-langsel.in-menu select{flex:1;max-width:none}.et-langsel.in-bar{min-height:30px;border:0;padding:0 4px;color:inherit;gap:5px}.et-langsel.in-bar select{height:30px!important;font-size:14px!important}@media(min-width:1100px) and (max-width:1699px){.util .wrap>.et-habla-it,.xu .xw>.et-habla,.xu .xw>.et-habla-it{display:none!important}}@media(max-width:430px){html.et-lx .mn2-hbook{font-size:11.5px!important;padding:0 8px!important;letter-spacing:.02em!important}html.et-lx .xburger .xl{display:none}html.et-lx .burger{font-size:12px!important}}@media(max-width:760px){html.et-lx .xbar a,html.et-lx .xbar button,html.et-lx .actionbar a,html.et-lx .actionbar button{font-size:12px!important;letter-spacing:.01em!important;padding-left:4px!important;padding-right:4px!important;white-space:normal!important;text-align:center;line-height:1.15!important;min-width:0!important}html.et-lx .etc-dock svg{display:none!important}html.et-lx .btns{min-width:0}html.et-lx .btns>*{white-space:normal!important;min-width:0!important;text-align:center}}.et-langsel.in-hero{display:none}@media(max-width:760px){.et-langsel.in-hero{display:flex;width:max-content;margin:14px auto 0;color:#fff;border-color:#55555a}}@media(max-width:1099px){.et-langsel.in-bar{display:none!important}}html.et-i18n-wait body{visibility:hidden}';
(function(){var s=D.createElement('style');s.textContent=CSS;(D.head||D.documentElement).appendChild(s)})();

/* ---- tell the shop which language the customer picked ---- */
function tag(b){var l=get();if(l==='en'||!b||typeof b!=='object')return b;var line='Customer language: '+EN[l],f=typeof b.notes==='string'||b.kind||b.service_type!==undefined?'notes':null;if(f&&String(b[f]||'').indexOf(line)<0)b[f]=(line+(b[f]?' | '+b[f]:'')).slice(0,500);return b}
var rf=window.fetch;if(rf)window.fetch=function(u,i){try{var url=typeof u==='string'?u:(u&&u.url)||'';if(i&&typeof i.body==='string'&&/\/functions\/v1\/booking-intake/.test(url)&&get()!=='en'){var b=JSON.parse(i.body);if(b&&typeof b==='object'){i=Object.assign({},i,{body:JSON.stringify(tag(b))})}}}catch(_){}return rf.call(this,u,i)};

window.ETI18n={get:get,set:set,names:NAMES,collect:function(){miss={};known=new WeakSet();root(D.body);return miss},misses:function(){return miss},_mk:mk};
window.__etI18n=function(l,d){if(l!==cur)return;dict=d;if(D.readyState==='loading')D.addEventListener('DOMContentLoaded',start);else start()};
function boot(){menus();new MutationObserver(function(){if(boot.t)return;boot.t=setTimeout(function(){boot.t=0;menus()},120)}).observe(D.body,{childList:true,subtree:true})}
if(D.readyState==='loading')D.addEventListener('DOMContentLoaded',boot);else boot();
/* first visit: a phone set to Creole, Portuguese or French starts in that language, as Spanish already does */
if(ls('et_lang')===null&&ls('et_xlang')===null){var nl=(navigator.language||'').slice(0,2).toLowerCase();if(X[nl])ls('et_xlang',nl)}
cur=get();
if(cur!=='en')D.documentElement.classList.add('et-lx');
if(X[cur]&&base()!=='en')ls('et_lang','en');
if(cur!=='en'&&U[cur]){if(X[cur]){D.documentElement.lang=cur;D.documentElement.classList.add('et-i18n-wait')}
  var s=D.createElement('script');s.src=U[cur];s.async=true;s.onerror=show;(D.head||D.documentElement).appendChild(s);setTimeout(show,1200)}
})();
