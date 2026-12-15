/* Google address autocomplete for pages that do not load et-v6-2.js (ETGoogle), e.g. /pages/checkout. Dec 15 2026 (Justin: "for all forms for easy address entrys").
   Places API (New) over fetch with the same referrer-locked BROWSER key as et-v6-2.js (never a server key). Session token per address, 250 ms debounce,
   4-char minimum, max 5 suggestions, US only, biased to South Florida, per-session request cap. After a pick, ONE Place Details call
   (addressComponents,formattedAddress,location, same session token, which ends the session) fills split fields / the county.
   Fail-soft: any error, 403 or the cap turns it off for the page (one console.warn) and the field is a plain text box again.
   Usage: ETAddrAC.attach(input, { single:true|false, street, city, state, zip, unit, county:<select>, countyMap:{'Broward County':'broward'}, onPick:fn(d) }) */
(function(){try{
  if(window.ETAddrAC)return;
  var KEY='AIzaSyAyXNBlL0iZoJ3US0n2eeHg0nPp7nUlSFg',API='https://places.googleapis.com/v1/',MAXREQ=60;
  var ss=null;try{ss=window.sessionStorage}catch(e){}
  var dead=false,warned=false,mem=0,uid=0;
  function es(){return /^es/i.test(document.documentElement.lang||'')}
  function warn(m,e){if(warned)return;warned=true;try{console.warn('[ET Google] '+m+', using the plain address field',e||'')}catch(x){}}
  function on(){return !!KEY&&!dead&&typeof window.fetch==='function'}
  function count(){var n=mem;try{n=Math.max(n,+(ss&&ss.getItem('et_gac_n'))||0)}catch(e){}return n}
  function bump(n){mem=n;try{ss&&ss.setItem('et_gac_n',String(n))}catch(e){}}
  function newTok(){return (window.crypto&&crypto.randomUUID)?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2)}
  function css(){
    if(document.getElementById('et-gac-css'))return;var s=document.createElement('style');s.id='et-gac-css';
    s.textContent='.et-gac{position:relative;display:block}.et-gac-l{position:absolute;z-index:50;left:0;right:0;top:calc(100% + 4px);margin:0;padding:6px;list-style:none;background:#fff;color:#16171a;border:1px solid #d9dce1;border-radius:12px;box-shadow:0 16px 36px rgba(0,0,0,.16);max-height:320px;overflow:auto;text-align:left}'
      +'.et-gac-l li{padding:11px 12px;border-radius:8px;cursor:pointer;font:600 15px/1.3 inherit;min-height:44px;box-sizing:border-box}.et-gac-l li small{display:block;font-weight:400;color:#4a515b;font-size:13px}'
      +'.et-gac-l li[aria-selected=true],.et-gac-l li:hover{background:#fff4f4}.et-gac-l .et-gac-by{cursor:default;min-height:0;padding:4px 12px 2px;font:400 11px/1.2 inherit;color:#6b7078;text-align:right}.et-gac-l .et-gac-by:hover{background:none}'
      +'.et-gac-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}';
    document.head.appendChild(s);
  }
  function esc(t){return String(t).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  function suggest(q,tok){
    var n=count();if(n>=MAXREQ){warn('request cap reached for this session');dead=true;return Promise.resolve(null)}
    bump(n+1);
    return fetch(API+'places:autocomplete',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json','X-Goog-Api-Key':KEY},
      body:JSON.stringify({input:q,sessionToken:tok,includedRegionCodes:['us'],languageCode:es()?'es':'en',locationBias:{circle:{center:{latitude:26.15,longitude:-80.28},radius:50000}}})})
    .then(function(r){if(!r.ok){dead=true;warn('autocomplete HTTP '+r.status);return null}return r.json()})
    .then(function(j){if(!j)return null;var out=[];
      (j.suggestions||[]).forEach(function(s){var p=s&&s.placePrediction;if(!p||!p.placeId)return;var sf=p.structuredFormat||{},
        main=(sf.mainText&&sf.mainText.text)||'',sec=((sf.secondaryText&&sf.secondaryText.text)||'').replace(/,\s*USA$/,''),full=((p.text&&p.text.text)||(main+(sec?', '+sec:''))).replace(/,\s*USA$/,'');
        if(full)out.push({main:main||full,sec:main?sec:'',full:full,pid:p.placeId})});
      return out.slice(0,5)})
    .catch(function(e){dead=true;warn('autocomplete error',e);return null});
  }
  function details(pid,tok){
    return fetch(API+'places/'+encodeURIComponent(pid)+'?sessionToken='+encodeURIComponent(tok),{credentials:'omit',headers:{'X-Goog-Api-Key':KEY,'X-Goog-FieldMask':'addressComponents,formattedAddress,location'}})
    .then(function(r){if(!r.ok){warn('place details HTTP '+r.status);return null}return r.json()})
    .then(function(j){if(!j)return null;var c=j.addressComponents||[];
      function g(t,s){for(var k=0;k<c.length;k++)if((c[k].types||[]).indexOf(t)>-1)return (s?c[k].shortText:c[k].longText)||c[k].longText||c[k].shortText||'';return ''}
      return {street:(g('street_number')+' '+g('route',1)).trim(),unit:g('subpremise'),city:g('locality')||g('sublocality')||g('neighborhood')||g('administrative_area_level_3'),state:g('administrative_area_level_1',1),
        zip:g('postal_code'),county:g('administrative_area_level_2'),formatted:String(j.formattedAddress||'').replace(/,\s*USA$/,''),lat:j.location&&j.location.latitude,lng:j.location&&j.location.longitude}})
    .catch(function(e){warn('place details error',e);return null});
  }
  function fire(el,t){try{el.dispatchEvent(new Event(t||'input',{bubbles:true}))}catch(e){}}
  function set(el,v){if(el&&v!=null&&v!==''){el.value=v;fire(el,'input');fire(el,'change')}}
  function attach(inp,o){
    if(!inp||inp.getAttribute('data-gac'))return;o=o||{};inp.setAttribute('data-gac','1');css();
    var id='et-gac-'+(++uid),wrap=document.createElement('span');wrap.className='et-gac';inp.parentNode.insertBefore(wrap,inp);wrap.appendChild(inp);
    var box=document.createElement('ul');box.className='et-gac-l';box.id=id;box.setAttribute('role','listbox');box.hidden=true;wrap.appendChild(box);
    var live=document.createElement('span');live.className='et-gac-sr';live.setAttribute('role','status');live.setAttribute('aria-live','polite');wrap.appendChild(live);
    inp.setAttribute('role','combobox');inp.setAttribute('aria-autocomplete','list');inp.setAttribute('aria-expanded','false');inp.setAttribute('aria-controls',id);
    var orig=inp.getAttribute('autocomplete');inp.setAttribute('autocomplete','off');
    var timer=0,seq=0,items=[],cur=-1,tok=null,last='';
    function close(){box.hidden=true;box.innerHTML='';items=[];cur=-1;inp.setAttribute('aria-expanded','false');inp.removeAttribute('aria-activedescendant')}
    function off(){close();if(orig)inp.setAttribute('autocomplete',orig)}
    function paint(){
      if(!items.length){close();return}
      box.innerHTML=items.map(function(it,i){return '<li role="option" id="'+id+'-'+i+'" data-i="'+i+'" aria-selected="'+(i===cur)+'">'+esc(it.main)+(it.sec?'<small>'+esc(it.sec)+'</small>':'')+'</li>'}).join('')+'<li class="et-gac-by" aria-hidden="true">'+(es()?'con tecnología de Google':'powered by Google')+'</li>';
      box.hidden=false;inp.setAttribute('aria-expanded','true');
      if(cur>-1){inp.setAttribute('aria-activedescendant',id+'-'+cur);var a=document.getElementById(id+'-'+cur);if(a&&a.scrollIntoView)try{a.scrollIntoView({block:'nearest'})}catch(e){}}else inp.removeAttribute('aria-activedescendant');
    }
    function pick(i){
      var it=items[i];if(!it)return;var t=tok;tok=null;seq++;clearTimeout(timer);close();
      inp.value=o.single?it.full:it.main;last=inp.value;fire(inp,'input');
      details(it.pid,t).then(function(d){
        if(!d||inp.value!==last)return;
        if(o.single){if(d.formatted&&/^\d/.test(d.formatted)){inp.value=d.formatted;last=inp.value;fire(inp,'input')}}
        else if(d.street){inp.value=d.street;last=inp.value;fire(inp,'input')}
        set(o.city,d.city);set(o.state,d.state);set(o.zip,d.zip);
        if(o.county&&d.county&&o.countyMap&&o.countyMap[d.county]){o.county.value=o.countyMap[d.county];fire(o.county,'change')}
        if(o.onPick)try{o.onPick(d)}catch(e){}
        if(o.unit){try{o.unit.focus()}catch(e){}}
      });
    }
    inp.addEventListener('input',function(){
      clearTimeout(timer);var q=inp.value.trim();
      if(!on()){off();return}
      if(q===last||q.length<4){seq++;close();return}
      timer=setTimeout(function(){var my=++seq;if(!tok)tok=newTok();
        suggest(q,tok).then(function(r){if(my!==seq||document.activeElement!==inp)return;if(r===null){off();return}items=r;cur=-1;paint();
          live.textContent=r.length?(es()?r.length+' sugerencias de dirección':r.length+' address suggestions'):''})},250);
    });
    inp.addEventListener('keydown',function(e){
      if(e.key==='Escape'){if(!box.hidden){e.preventDefault();close()}return}
      if(box.hidden||!items.length)return;
      if(e.key==='ArrowDown'){e.preventDefault();cur=(cur+1)%items.length;paint()}
      else if(e.key==='ArrowUp'){e.preventDefault();cur=cur<=0?items.length-1:cur-1;paint()}
      else if(e.key==='Enter'&&cur>-1){e.preventDefault();pick(cur)}
      else if(e.key==='Tab')close();
    });
    box.addEventListener('mousedown',function(e){e.preventDefault()});
    box.addEventListener('click',function(e){var li=e.target.closest('li[data-i]');if(li)pick(+li.getAttribute('data-i'))});
    inp.addEventListener('blur',function(){setTimeout(close,150)});
  }
  window.ETAddrAC={attach:attach,on:on};
}catch(e){try{console.warn('[ET Google] address autocomplete disabled',e)}catch(x){}}})();

/* /pages/checkout: service address (single line) + county select (filled from the place's county so the mobile fee is right) */
(function(){
  function go(){var a=document.getElementById('etc-addr');if(!a||!window.ETAddrAC)return;
    ETAddrAC.attach(a,{single:true,county:document.getElementById('etc-county'),countyMap:{'Broward County':'broward','Palm Beach County':'palm_beach','Miami-Dade County':'miami_dade'}})}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',go);else go();
})();
