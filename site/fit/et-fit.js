/* et-fit.js (Dec 25 2026): three things. 1 and 2 are on the wheel and tire product pages (the theme's assets/et-item.js draws the page and calls this file;
   templates/page.item.liquid loads it from extreme-tires-website.vercel.app/fit/et-fit.js, so a change here needs a merge, not a theme publish).
   1. "Fits your vehicle" (Justin: "like it fits your vehicle feature like ebay and amazon"): the shopper picks year, make and model once
      (localStorage et_garage). Every wheel and tire page then says if the item fits. Checked against the vehicle's factory data
      (Wheel-Size.com, through /sizes/?factoryOnly=1): bolt pattern, center bore, rim size and offset, tire sizes. Green "Fits" is only
      shown when all of that is on file and agrees. Anything else says what matches and what our team still has to confirm.
      "Add my vehicle" (Justin: "if they have an account with vehicle in them do an add my vehicle"): a shopper with a My Extreme Tires
      account picks one of their vehicles, or saves the one they typed. The list is asked for on the tap, for that session only, and is
      never stored. A vehicle that came from the account goes away here too once they sign out.
   2. Good / Better / Best matching tires on every wheel page (Justin: "the matching tires on the wheel always gvie a good better best").
      Same brand tiers as the tires page (et-finder.js gbbTier) and the staff app: change all three together.
   3. "Fits" badges on the wheel and tire lists (/pages/wheels, /pages/tires, the finders on the home page; Dec 26 2026). The theme's
      assets/et-finder.js draws the lists, loads this file and calls ETFit.list(). Same vehicle, same rules: a green "Fits" needs all of the data.
      Above the list the shopper adds the vehicle, then sees only the wheels with its bolt pattern, or picks one of its factory tire sizes.
      Nothing is filtered until they tap (owner rule, Dec 7 2026: the lists open in full). */
(function(){
  'use strict';
  /* ================= rules (no page access, tested on their own) ================= */
  var BEST=/^(michelin|bridgestone|continental|pirelli|goodyear|yokohama|toyo|nitto|bf ?goodrich|dunlop|mickey thompson|nokian)\b/i,
    BETTER=/^(hankook|falken|cooper|kumho|general|firestone|nexen|sumitomo|uniroyal|mastercraft|kelly|laufenn|nankang|milestar|ironman|kenda|hercules|atturo|fury|gt ?radial|achilles|federal|vredestein|ohtsu|maxxis|giti|dick cepek)\b/i;
  function tier(b){b=String(b||'').trim();return BEST.test(b)?2:BETTER.test(b)?1:0}
  function num(v){var n=parseFloat(v);return v!==''&&v!=null&&isFinite(n)?n:null}
  function price(t){var p=t&&t.price&&t.price.display;return typeof p==='number'&&isFinite(p)&&p>0?p:null}
  function od(w,a,d){return d+2*w*a/2540}
  function parse(z){var m=/^(?:P|LT)?(\d{3})\/(\d{2})Z?R(\d{2}(?:\.5)?)/i.exec(String(z||'').trim());return m?{w:+m[1],a:+m[2],d:+m[3],z:m[1]+'/'+m[2]+'R'+m[3],od:od(+m[1],+m[2],+m[3])}:null}
  /* "5X114.3/5X127" -> [[5,114.3],[5,127]] */
  function bolts(s){var o=[];String(s||'').toUpperCase().split(/[\/,]/).forEach(function(x){var m=/^\s*(\d{1,2})\s*X\s*([\d.]+)/.exec(x);if(m)o.push([+m[1],+m[2]])});return o}
  function sameBolt(a,b){return a.some(function(x){return b.some(function(y){return x[0]===y[0]&&Math.abs(x[1]-y[1])<.3})})}

  /* approved section widths for a rim width (same chart as the website proxy, lib/wheelpros/handlers.js RIM_CHART) */
  var CHART=[[155,4,5.5],[165,4.5,6],[175,5,6.5],[185,5,7],[195,5.5,7],[205,5.5,7.5],[215,6,7.5],[225,6,8],[235,6.5,8.5],[245,7,8.5],[255,7.5,9],[265,7.5,9.5],[275,8,9.5],[285,8.5,10],[295,8.5,10.5],[305,9,11],[315,9.5,11],[325,10,11.5],[335,10.5,12],[345,11,12.5],[355,11.5,13]];
  function wOk(w,rim){return CHART.some(function(r){return r[0]===w&&rim>=r[1]&&rim<=r[2]})}
  /* what people run on each rim, most common first */
  var CAR={13:'175/70 165/65 185/60',14:'185/65 185/60 175/65 195/70 205/70 185/70',15:'195/65 205/65 185/65 195/60 185/55 215/70 205/60 195/55 195/50 225/70 235/60',16:'205/55 215/60 205/60 215/55 225/60 205/50 215/65 195/55 225/50 235/60',
      17:'225/45 215/55 225/65 235/45 225/50 215/45 215/50 225/55 235/65 245/45 235/55 225/60 205/50 255/40 245/40',18:'225/40 235/45 225/45 245/40 225/60 235/60 245/45 225/55 235/50 235/40 255/40 235/55 255/35 265/35 275/35 285/35 275/40 295/35',
      19:'245/40 235/55 245/45 235/35 255/35 235/40 225/45 225/55 255/50 255/40 275/35 275/40 265/35 285/35 265/50 295/35 305/30 285/30 325/30',20:'245/45 255/45 245/40 255/50 255/35 245/35 275/40 235/50 265/50 275/45 275/35 285/35 285/40 295/35 305/35 305/30 315/35',
      21:'265/45 275/45 245/35 255/40 285/40 275/40 285/45 265/40 295/35 315/35',22:'265/35 265/40 255/35 255/30 245/30 285/35 285/40 275/40 305/40 305/35 295/30',23:'275/35 285/35 295/35',24:'275/25 255/30 295/35 305/35'},
    TRUCK={15:'235/75 225/75 255/70 235/70 265/70',16:'265/75 245/75 265/70 285/75 235/70 225/75 245/70 255/70 235/85 215/85',17:'265/70 285/70 245/75 245/70 265/65 255/75 235/80 245/65 235/65 255/65 275/70 315/70 305/65 295/70',
      18:'275/65 275/70 265/70 265/60 285/65 255/70 265/65 275/60 285/60 295/70 245/60 235/65 295/65 325/65 305/65 325/60',19:'255/60 255/55 235/55 245/55 255/50 265/50 275/55',20:'275/55 275/60 275/65 265/50 285/55 255/55 295/60 305/55 285/50 295/55 305/50 255/50 245/50 275/50 325/60 285/45 315/60',
      21:'275/50 285/45 265/45 275/45',22:'285/45 275/50 305/40 305/45 285/50 275/45 265/40 285/55 325/50 295/45 285/40 255/45 325/45 305/50',24:'295/35 305/35 275/45 285/40 285/35 315/35 275/30 325/40 285/45 255/30',26:'305/30 295/30 275/30','19.5':'225/70 245/70 265/70'};
  /* car, truck, or off-road utility vehicle (UTV) */
  function kindOf(s){var b=bolts(s.boltPattern);if(b.some(function(x){return x[0]===4&&[110,115,136,137,156].indexOf(Math.round(x[1]))>-1}))return 'utv';
    if(b.some(function(x){return x[0]>=6||(x[0]===5&&(Math.abs(x[1]-127)<.3||Math.abs(x[1]-139.7)<.3||x[1]===150||Math.abs(x[1]-135)<.3))}))return 'truck';var o=num(s.offset);return o!=null&&o<=0&&s.diameter>=16?'truck':'car'}
  function needsLT(s){return bolts(s.boltPattern).some(function(x){return x[0]>=8})&&num(s.diameter)!==19.5}
  /* tire sizes to try on this wheel, best first. fit = the shopper's vehicle data (only passed when the wheel's bolt pattern matches it) */
  function sizesFor(s,fit){var d=num(s.diameter),rw=num(s.width),k=kindOf(s),out=[],seen={};if(!d||k==='utv')return [];
    function add(z,src){var p=parse(z);if(!p||p.d!==d||seen[p.z]||(rw&&!wOk(p.w,rw)))return;seen[p.z]=1;out.push({z:p.z,w:p.w,a:p.a,d:p.d,od:p.od,src:src})}
    var list=((k==='truck'?TRUCK:CAR)[d]||(k==='truck'?CAR:TRUCK)[d]||'').split(' ').filter(Boolean).map(function(x){return x+'R'+d});
    var ft=(fit&&fit.tires)||[];if(!ft.length&&fit)ft=(fit.oeSizes||[]).map(function(x){return {size:x,oe:true}}).concat((fit.optionSizes||[]).map(function(x){return {size:x}}));
    if(ft.length){ft.forEach(function(t){if(t.oe)add(t.size,'factory')});ft.forEach(function(t){add(t.size,'factory')});
      var ods=ft.map(function(t){return (parse(t.size)||{}).od}).filter(Boolean);
      if(ods.length){var hi=k==='truck'?1.08:1.03,near=(TRUCK[d]||'').split(' ').concat((CAR[d]||'').split(' ')).filter(Boolean).map(function(x){return parse(x+'R'+d)}).filter(function(p){return ods.some(function(o){return p.od>=o*.97&&p.od<=o*hi})});
        var off=function(p){return Math.min.apply(null,ods.map(function(o){return Math.abs(p.od-o)}))};near.sort(function(a,b){return off(a)-off(b)});near.forEach(function(p){add(p.z,'height')});return out}}
    var want=rw?rw*25.4*(k==='truck'?1.2:1.13):0;
    list.map(function(z,i){var p=parse(z);return {z:z,r:i*4+(want?Math.abs(p.w-want):0)}}).sort(function(a,b){return a.r-b.r}).forEach(function(x){add(x.z,'popular')});return out}

  /* tires we never offer here: UTV tires that share a rim size, trailer tires, and winter tires (South Florida) */
  function usable(t,lt){var n=String(t.name||''),f=String(t.finish||'');if(/^efx\b/i.test(t.brand||'')||/trailer/i.test(f)||/winter|blizzak|hakka|x-?ice|ice ?contact|\bsnow\b|studd|frost|observe g/i.test(n))return false;return !lt||/light truck/i.test(f)}
  function inStock(t){var s=(t.stock||{}).status;return s==='in_stock'||s==='low'}
  /* one tire per tier with the price going up: the lowest-priced set that does. Better and Best are only ever by brand.
     Good is the cheapest value brand, or the cheapest name brand when the size has no value brand under it. */
  function pick(list,lt){var a=(list||[]).filter(function(t){return price(t)!=null&&inStock(t)&&usable(t,lt)}).sort(function(x,y){return price(x)-price(y)});
    function bn(t){return String(t.brand||'').toLowerCase()}
    var T=[0,1,2].map(function(k){return a.filter(function(t){return tier(t.brand)===k})}),best=null,sum=1e12;
    function go(g,w){T[1].forEach(function(b){if(b===g||price(b)<=price(g))return;var u=T[2].filter(function(t){return price(t)>=price(b)})[0];if(!u)return;var s=price(g)+price(b)+price(u)+w+(bn(g)===bn(b)?40:0);if(s<sum){sum=s;best=[g,b,u]}})}
    T[0].slice(0,6).forEach(function(g){go(g,0)});if(!best)T[1].slice(0,6).forEach(function(g){go(g,0)});
    if(best)return best;
    /* a tier is missing in this size: keep what is there, still in price order */
    var o=[T[0][0]||null,T[1][0]||null,null];o[2]=T[2].filter(function(t){return (!o[1]||price(t)>=price(o[1]))&&(!o[0]||price(t)>=price(o[0]))})[0]||null;
    if(o[0]&&o[1]&&price(o[1])<price(o[0]))o[1]=T[1].filter(function(t){return price(t)>=price(o[0])})[0]||null;
    if(!o[0]&&T[1].length>1){o[0]=T[1][0];o[1]=T[1][1]}
    return o}
  function full(p){return !!(p[0]&&p[1]&&p[2])}
  function count(p){return p.filter(Boolean).length}

  /* the data for one version of the vehicle ("5.0L V8, 460 hp"); no version picked, or one no longer listed = every version together */
  function pickVersion(f,name){var v=f&&name&&(f.versions||[]).filter(function(x){return x.name===name})[0];if(!v)return f;var o={};for(var k in f)o[k]=f[k];
    o.bolts=v.bolts;o.bolt=v.bolt;o.hubs=v.hubs;o.rims=v.rims;o.tires=v.tires;o.minRim=v.minRim;o.version=v.name;return o}
  /* speed ratings from slow to fast; "(Y)" is over Y */
  var SPEED='LMNPQRSTUHVWY';function speedOf(x){x=String(x||'').toUpperCase();var i=SPEED.indexOf(x.replace(/[()]/g,''));return x&&x.length<4&&i>-1?i+(x[0]==='('?.5:0):-1}
  /* factory wheel and tire setups as table rows, factory first; same setup on several versions is one row */
  function setups(f){var a=[],seen={};(f.version?(f.versions||[]).filter(function(v){return v.name===f.version}):f.versions||[]).forEach(function(v){(v.setups||[]).forEach(function(s){var k=JSON.stringify([s.front&&[s.front.tire,s.front.d,s.front.w,s.front.et],s.rear&&[s.rear.tire,s.rear.d,s.rear.w,s.rear.et]]);if(!seen[k]){seen[k]=1;a.push(s)}else if(s.oe)a.forEach(function(x,i){if(!x.oe&&JSON.stringify([x.front&&[x.front.tire,x.front.d,x.front.w,x.front.et],x.rear&&[x.rear.tire,x.rear.d,x.rear.w,x.rear.et]])===k)a[i]=s})})});
    return a.filter(function(x){return x.oe}).concat(a.filter(function(x){return !x.oe}))}

  /* ---------- vehicles from a customer's account: work orders spell them "FORD F150 SUPERCREW", "TESLA Y" ---------- */
  function alnum(x){return String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]/g,'')}
  var MAKE={bmw:'BMW',gmc:'GMC',mini:'MINI',chevy:'Chevrolet',vw:'Volkswagen',mercedes:'Mercedes-Benz',mercedesbenz:'Mercedes-Benz'};
  function nice(v){var t=function(x){return String(x==null?'':x).replace(/\s+/g,' ').trim()},mk=t(v.make),md=t(v.model),flat=!/[a-z]/.test(md);
    mk=MAKE[alnum(mk)]||(/[a-z]/.test(mk)&&/[A-Z]/.test(mk)?mk:mk.toLowerCase().replace(/(^|[\s-])([a-z])/g,function(m,a,b){return a+b.toUpperCase()}));
    if(mk&&md.toLowerCase().indexOf(mk.toLowerCase()+' ')===0)md=md.slice(mk.length+1);
    if(/^tesla$/i.test(mk)&&/^[3sxy]$/i.test(md))md='Model '+md.toUpperCase();
    if(flat)md=md.replace(/[A-Z]{4,}/g,function(w){return w==='XDRIVE'?'xDrive':w[0]+w.slice(1).toLowerCase()});
    if(mk==='BMW')md=md.replace(/^(M?\d{3})([A-Z]{1,2})\b/,function(m,a,b){return a+b.toLowerCase()});
    if(mk==='Ford')md=md.replace(/^F(\d{3})\b/,'F-$1');
    return {year:t(v.year),make:mk,model:md,trim:t(v.trim),nick:t(v.nickname)}}
  function carKey(v){return [v.year,v.make,v.model].map(alnum).join('|')}
  /* the account's own list first, then the cars from shop visits; the same car is on it once */
  function cars(mine,shop){var seen={};return (mine||[]).concat(shop||[]).filter(Boolean).map(nice).filter(function(v){var k=carKey(v);if(!v.make||!v.model||seen[k])return false;seen[k]=1;return true}).slice(0,30)}
  /* the one entry of the model list a work-order name can only mean ("F150 SUPERCREW" = F-150), else null and the shopper picks it */
  function matchModel(name,list){var w=alnum(name),a=(list||[]).map(function(x){return {x:String(x),n:alnum(x)}}).filter(function(o){return o.n}),e=a.filter(function(o){return o.n===w})[0];if(!w)return null;if(e)return e.x;
    var h=a.filter(function(o){return o.n.length>1&&w.indexOf(o.n)===0&&!(/\d$/.test(o.n)&&/^\d/.test(w.slice(o.n.length)))}).sort(function(x,y){return y.n.length-x.n.length})[0];if(h)return h.x;
    h=a.filter(function(o){return o.n.indexOf(w)===0});return w.length>1&&h.length===1?h[0].x:null}

  /* ---------- does it fit? -> {s:'yes'|'check'|'no', h: headline, l:[lines]} ---------- */
  function inch(mm){return (Math.round(mm/25.4*10)/10).toFixed(1)}
  function wheelFit(it,specs,f){var s=it.size||{},fb=[];((f.bolts&&f.bolts.length)?f.bolts:[f.bolt]).forEach(function(b){fb=fb.concat(bolts(b))});
    var wb=bolts(s.boltPattern),fbt=(f.bolts&&f.bolts.length?f.bolts:[f.bolt]).filter(Boolean).join(' / ').toUpperCase(),l=[];
    if(!fb.length)return {s:'check',h:'ask',l:[['nobolt']]};
    if(it.trailer)return {s:'no',h:'no',l:[['trailer']]};
    if(!wb.length)return {s:'check',h:'check',l:[['blank',fbt]]};
    if(!sameBolt(wb,fb))return {s:'no',h:'no',l:[['bolt-no',fbt,String(s.boltPattern).replace(/\//g,' / ')]]};
    var ok=true,all=(f.bolts||[]).every(function(b){return sameBolt(wb,bolts(b))});
    if(all)l.push(['bolt-ok',fbt]);else{ok=false;l.push(['bolt-some',fbt])}
    var cb=num(specs&&(specs.centerbore!=null?specs.centerbore:specs.centerBore)),hubs=(f.hubs||[]).filter(Boolean);
    if(cb&&hubs.length){var mn=Math.min.apply(null,hubs),mx=Math.max.apply(null,hubs);if(cb<mn-.3)return {s:'no',h:'no',l:[['hub-no',cb,mn]]};if(cb>=mx-.3)l.push(cb>mx+.3?['hub-ring',cb,mx]:['hub-ok']);else{ok=false;l.push(['hub-check'])}}else{ok=false;l.push(['hub-check'])}
    var d=num(s.diameter),w=num(s.width),o=num(s.offset),rims=(f.rims||[]).filter(function(r){return r.d&&r.w}),ds=rims.map(function(r){return r.d}),pos=rims.filter(function(r){return r.et!=null});
    if(ds.length&&d){var dm=Math.min.apply(null,ds),dx=Math.max.apply(null,ds);var br=Math.max(dm,f.minRim||0);if(d<dm){ok=false;l.push(['small',d,dm])}else if(d<br){ok=false;l.push(['brake',br])}else if(d>dx+2){ok=false;l.push(['big',d,dx])}else l.push(['dia-ok',d])}else ok=false;
    if(pos.length&&w&&o!=null){var half=w*25.4/2,out=half-o,inn=half+o,mo=Math.max.apply(null,pos.map(function(r){return r.w*25.4/2-r.et})),mi=Math.max.apply(null,pos.map(function(r){return r.w*25.4/2+r.et}));
      if(out>mo+13){ok=false;l.push(['out',inch(out-mo)])}else if(inn>mi+8){ok=false;l.push(['in',inch(inn-mi)])}else l.push(['pos-ok'])}else{ok=false;l.push(['pos-check'])}
    return {s:ok?'yes':'check',h:ok?'yes':'bolts',l:l}}
  function tireFit(it,f,specs){if(/trailer/i.test(it.finish||''))return {s:'no',h:'no',l:[['trailer']]};
    var s=it.size||{},w=num(s.section||s.width),a=num(s.aspectRatio),d=num(s.diameter),l=[];
    var ts=(f.tires&&f.tires.length)?f.tires:(f.oeSizes||[]).map(function(z){return {size:(parse(z)||{}).z,oe:true,axles:['all']}}).concat((f.optionSizes||[]).map(function(z){return {size:(parse(z)||{}).z,axles:['all']}}));
    ts=ts.filter(function(t){return t.size});if(!ts.length||!w||!a||!d)return {s:'check',h:'ask',l:[['nosize']]};
    var z=w+'/'+a+'R'+d,hit=ts.filter(function(t){return t.size===z})[0],names=ts.filter(function(t){return t.oe}).concat(ts.filter(function(t){return !t.oe})).map(function(t){return t.size}).filter(function(x,i,r){return r.indexOf(x)===i}).slice(0,6);
    if(hit){var ax=hit.axles||['all'],one=ax.indexOf('all')<0&&ax.length===1?ax[0]:'';l.push([hit.oe?'size-oe':'size-opt',z]);var li=/\b(\d{2,3})(?:\/\d{2,3})?[A-Z]\b/.exec(String(it.finish||'').replace(/\d+K-mile/i,''));if(one)l.push([one]);else if(ax.length>1)l.push(['mixed']);
      li=li?+li[1]:num(specs&&specs.loadIndex);var low=0;if(hit.load&&!li){low=1;l.push(['load-ask',hit.load])}else if(hit.load&&li<hit.load){low=1;l.push(['load',li,hit.load])}else if(hit.load)l.push(['load-ok',li]);
      /* speed rating: under every factory listing for this size = to confirm; under only some of them = said, the version decides */
      var sm=/\b\d{2,3}(?:\/\d{2,3})?(\([A-Z]\)|[A-Z])(?![A-Za-z])/.exec(String(it.finish||'').replace(/\d+K-mile/i,'')),sp=sm?sm[1]:specs&&specs.speedRating,sr=speedOf(sp),fs=(hit.speeds||[]).slice().sort(function(x,y){return speedOf(x)-speedOf(y)});
      if(fs.length&&sr>-1){if(sr<speedOf(fs[0])){low=1;l.push(['speed',sp,fs[0]])}else if(sr<speedOf(fs[fs.length-1]))l.push(['speed-some',sp,fs[fs.length-1]]);else l.push(['speed-ok',sp])}
      return low?{s:'check',h:'match',l:l,sizes:names}:{s:'yes',h:one||'yes',l:l,sizes:names}}
    var ds=ts.map(function(t){return parse(t.size).d}),mine=od(w,a,d),near=ts.some(function(t){var p=parse(t.size);return Math.abs(p.od-mine)/p.od<=.03});
    if(ds.indexOf(d)<0)return {s:'no',h:'rim',l:[['rim-no',d,ds.filter(function(x,i,r){return r.indexOf(x)===i}).sort().join('", ')]],sizes:names};
    return near?{s:'check',h:'near',l:[['near',z]],sizes:names}:{s:'no',h:'size',l:[['size-no',z]],sizes:names}}

  /* the short answer on a card of the lists -> {s, t: text, n: how good} or null when there is nothing to say */
  function listFit(type,it,f){if(!f)return null;var r;
    if(it.trailer||(type==='tire'&&/trailer/i.test(it.finish||'')))return {s:'no',t:'For trailers only',n:0};
    if(type==='tire'){r=tireFit(it,f,null);
      return r.s==='yes'?{s:'yes',t:r.h==='front'?'Fits the front':r.h==='rear'?'Fits the rear':'Fits your vehicle',n:100}:r.h==='match'?{s:'check',t:'Size matches',n:50}:r.h==='ask'?null:{s:'no',t:'Not a factory size',n:0}}
    if(kindOf(it.size||{})==='utv')return null;r=wheelFit(it,it,f);/* list items carry their center bore when we have it */
    return r.s==='yes'?{s:'yes',t:'Fits your vehicle',n:100}:r.s==='no'?{s:'no',t:'This size does not fit',n:0}:r.h==='bolts'?{s:'check',t:'Bolt pattern matches',n:50-10*r.l.filter(function(x){return /^(small|brake|big|out|in|bolt-some)$/.test(x[0])}).length}:null}
  /* one card = one wheel design with several sizes: the size that fits best goes first, because the card's photo and links open the first one */
  function bestFirst(type,list,f){var k=0,n=0;(list||[]).forEach(function(it,i){var r=listFit(type,it,f);if(r&&r.n>n){n=r.n;k=i}});return k?[list[k]].concat(list.slice(0,k),list.slice(k+1)):list}
  /* the badge of a card. None of the sizes on it fit = no badge, the design can come in others */
  function cardFit(type,list,f){var r=listFit(type,list[0]||{},f);return r&&r.s==='no'&&list.length>1?null:r}
  function boltsOf(f){return ((f&&f.bolts&&f.bolts.length?f.bolts:[f&&f.bolt])||[]).filter(Boolean).map(function(b){return String(b).toUpperCase()}).filter(function(x,i,a){return a.indexOf(x)===i})}
  /* the vehicle's own tire sizes, factory first: [{z, at: ''|'front'|'rear'}] */
  function sizesOf(f){var seen={},a=((f&&f.tires)||[]).filter(function(t){return t.size&&parse(t.size)});if(!a.length&&f)a=(f.oeSizes||[]).concat(f.optionSizes||[]).map(function(z,i){return {size:(parse(z)||{}).z,oe:i<(f.oeSizes||[]).length}}).filter(function(t){return t.size});
    return a.filter(function(t){return t.oe}).concat(a.filter(function(t){return !t.oe})).filter(function(t){return seen[t.size]?0:seen[t.size]=1}).slice(0,8).map(function(t){var x=t.axles||['all'];return {z:t.size,at:x.length===1&&x[0]!=='all'?x[0]:''}})}

  var R={listFit:listFit,bestFirst:bestFirst,cardFit:cardFit,boltsOf:boltsOf,sizesOf:sizesOf,tier:tier,pick:pick,full:full,sizesFor:sizesFor,kindOf:kindOf,needsLT:needsLT,wheelFit:wheelFit,tireFit:tireFit,pickVersion:pickVersion,setups:setups,parse:parse,bolts:bolts,sameBolt:sameBolt,nice:nice,cars:cars,matchModel:matchModel};
  if(typeof module!=='undefined'&&module.exports){module.exports=R;return}
  if(window.ETFit)return;
  var CSS=[
    '.efit{margin:14px 0 0;padding:14px 16px;border:1px solid #dfe1e6;border-left:4px solid #8a919c;border-radius:10px;background:#f6f6f7;color:#26292e;font-size:14px;line-height:1.45}',
    '.efit--yes{background:#eef7f0;border-color:#b9dcc3;border-left-color:#15803d}.efit--check{background:#fff8e6;border-color:#efdca6;border-left-color:#b45309}.efit--no{background:#fdf0f0;border-color:#efc6c6;border-left-color:#c81e1e}',
    '.efit-h{display:block;font:800 16px/1.3 Montserrat,Arial,sans-serif;color:#16171a}.efit--yes .efit-h{color:#14532d}.efit--no .efit-h{color:#991b1b}',
    '.efit p{margin:6px 0 0;color:#3d434c}.efit ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:4px}.efit li{position:relative;padding-left:16px}.efit li:before{content:"";position:absolute;left:2px;top:8px;width:6px;height:6px;border-radius:50%;background:#5b616b}',
    '.efit .efit-n{font-size:12.5px;color:#565c66}.efit .etf-btn{border-radius:10px;min-height:44px;padding:0 14px;font-size:13px;margin-top:10px}',
    '.efit--row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px}.efit--row>div{flex:1 1 200px}.efit--row p{margin-top:3px}.efit--row .etf-btn{margin:0}',
    '.efit-b{display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;margin-top:6px}.efit-l{appearance:none;border:0;background:none;padding:10px 0;font:700 14px/1.2 Inter,Arial,sans-serif;color:#16171a;text-decoration:underline;text-underline-offset:3px;cursor:pointer}',
    '.efit-s{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px}.efit-s span{display:block;margin:0 0 4px;font:600 12px/1.3 Inter,Arial,sans-serif;color:#565c66}.efit-s select{width:100%;min-height:46px;padding:0 8px;border:1px solid #c4c8cf;border-radius:8px;background:#fff;color:#16171a;font:600 16px Inter,Arial,sans-serif;color-scheme:light}.efit-s select:disabled{background:#eceef1;color:#767c86}',
    '.efit-v{display:block;margin-top:10px}.efit-v span{display:block;margin:0 0 4px;font:600 12px/1.3 Inter,Arial,sans-serif;color:#565c66}.efit-v select{width:100%;max-width:360px;min-height:46px;padding:0 10px;border:1px solid #c4c8cf;border-radius:8px;background:#fff;color:#16171a;font:600 16px Inter,Arial,sans-serif;color-scheme:light}',
    '.eti .efit .efit-d{margin:10px 0 0;padding:0;border:0;border-top:1px solid rgba(22,23,26,.14);border-radius:0;background:none!important}.eti .efit .efit-d summary{padding:12px 0;font:700 14px/1.3 Inter,Arial,sans-serif;color:#16171a;cursor:pointer}.efit-d dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:10px 16px;margin:0 0 14px}.efit-d dt{font-size:12.5px;color:#565c66}.efit-d dd{margin:2px 0 0;font-weight:700;color:#16171a}',
    '.efit-d table{width:100%;border-collapse:collapse;font-size:13.5px;font-variant-numeric:tabular-nums;color:#26292e}.efit-d caption{text-align:left;padding:0 0 4px;font-weight:700;color:#16171a}.efit-d th{padding:6px 8px 6px 0;text-align:left;font-size:12.5px;font-weight:600;color:#565c66}.efit-d td{padding:7px 8px 7px 0;border-top:1px solid rgba(22,23,26,.12);vertical-align:bottom}.efit-d .efit-r td{padding-top:0;border-top:0}.efit-d td{white-space:nowrap}.efit-d td i{display:block;font-style:normal;font-size:12px;color:#565c66}.efit-d small{display:block;font-size:12px;color:#565c66}',
    '.efit--row>.efit-b{flex:0 1 auto;margin:0}.efit-m{display:grid;gap:8px;margin:10px 0 0}.efit-m button{appearance:none;display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:52px;padding:8px 14px;border:1px solid #c4c8cf;border-radius:10px;background:#fff;color:#16171a;font:700 15px/1.3 Inter,Arial,sans-serif;text-align:left;cursor:pointer}.efit-m button:after{content:"";flex:none;width:8px;height:8px;border:solid #5b616b;border-width:2px 2px 0 0;transform:rotate(45deg)}.efit-m button:hover{border-color:#16171a}.efit-m small{display:block;font-weight:500;font-size:13px;color:#565c66}',
    '@media(min-width:700px){.efit-m{grid-template-columns:repeat(auto-fit,minmax(230px,1fr))}}',
    '.efit--bar{margin:0;text-align:left}.efit--bar .efit-h i{display:block;font:600 12.5px/1.3 Inter,Arial,sans-serif;color:#565c66}.efit-c{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.efit-c button{appearance:none;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border:1px solid #8a919c;border-radius:10px;background:#fff;color:#16171a;font:700 14px/1.2 Inter,Arial,sans-serif;cursor:pointer}.efit-c button:hover{border-color:#16171a}.efit-c small{font-size:12px;font-weight:600;color:#565c66}.efit-c button[aria-pressed=true]{background:#15803d;border-color:#15803d;color:#fff}.efit-c button[aria-pressed=true] small{color:#fff}.efit-c button[aria-pressed=true]:before{content:"";width:6px;height:11px;margin:-3px 2px 0 1px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}',
    '.etf-fit{align-self:flex-start;display:inline-flex;align-items:center;gap:6px;margin:0 0 4px;padding:5px 9px;border-radius:6px;font:700 12.5px/1.2 Inter,Arial,sans-serif;background:#eceef1;color:#4a505a}.etf-fit--yes{background:#15803d;color:#fff}.etf-fit--yes:before{content:"";width:5px;height:9px;margin:-2px 1px 0;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}.etf-fit--check{background:#ffedc2;color:#7a3a05}',
    '@media(max-width:699px){.etf-grid>.etf-card--row .etf-fit{grid-area:brand;justify-self:end;align-self:end;margin:8px 0 0}.efit-c button{padding:0 11px;font-size:13.5px}}',
    '@media(min-width:700px){.efit--bar:not(.efit--row):not(.efit--ask){display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:20px}.efit--bar>*{grid-column:1/-1}.efit--bar>.efit-h{grid-column:1}.efit--bar>.efit-h+.efit-b{grid-column:2;margin:0}}',
    '.efit .efit-e{color:#991b1b;font-weight:700}.efit-z a{display:inline-block;padding:4px 0;margin-right:8px;font-weight:700}',
    '.egbb-w{margin-top:14px;min-width:0}.egbb-h{display:grid;gap:8px;margin:0 0 12px}.egbb-h p{margin:0;font-size:14px;color:#3d434c}',
    '.egbb-s span{white-space:nowrap}.egbb-s{display:inline-flex;align-items:center;gap:10px;font:700 14px Inter,Arial,sans-serif;color:#16171a}.egbb-s select{min-height:44px;padding:0 10px;border:1px solid #c4c8cf;border-radius:8px;background:#fff;color:#16171a;font:700 16px Inter,Arial,sans-serif;color-scheme:light}',
    '.eti .etf-up .egbb-l{list-style:none;margin:0;padding:0;display:grid;gap:14px}',
    '.eti .etf-up .egbb-l li{display:grid;grid-template-columns:96px minmax(0,1fr);grid-template-rows:auto;gap:10px 14px;align-items:start;padding:14px;border:1px solid #dfe1e6;border-radius:12px;background:#fff;min-width:0}',
    '.egbb-l .egbb-t{grid-column:1/-1;display:flex;align-items:center;gap:10px;margin:0;font-size:13px;color:#4a505a}.egbb-t b{padding:6px 14px;border-radius:999px;background:#e6e8ec;color:#16171a;font:800 13px/1 Montserrat,Arial,sans-serif}.egbb-t--1 b{background:#FCD12A}.egbb-t--2 b{background:#16171a;color:#fff}',
    '.egbb-l .eti-rim{width:96px;height:96px}.egbb-i{display:grid;gap:3px;min-width:0;justify-items:start}.egbb-i p{margin:0;font-size:14px;color:#3d434c}.egbb-i .etf-price{margin-top:4px}.egbb-i .etf-stock{margin-top:4px}.egbb-4{font-size:14px;color:#3d434c}.egbb-4 b{color:#16171a}',
    '.eti .etf-up .egbb-l .etf-spec{font-size:14px}.eti .etf-up .egbb-l .egbb-call{font-size:17px}.eti .etf-up .egbb-l li .etf-btn{grid-column:1/-1;margin:2px 0 0;align-self:end}.egbb--none .egbb-i{grid-column:1/-1}',
    '.eti .etf-up .egbb-l li.eti-ph{height:190px;border:0;background:#f3f4f6}',
    '@media(max-width:380px){.efit-s{grid-template-columns:minmax(0,1fr)}}',
    '@media(min-width:700px){.eti .eti-more--w{grid-template-columns:minmax(0,1fr)}.eti .eti-more--w>:last-child{order:-1}',
    '.eti .etf-up .egbb-l{grid-template-columns:repeat(3,minmax(0,1fr))}.eti .etf-up .egbb-l li{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto 1fr auto}.eti .etf-up .egbb-l .eti-rim{width:100%;height:170px;grid-template:100%/100%}.egbb--none .egbb-i{grid-row:2/4}.eti .etf-up .egbb-l li.eti-ph{height:400px}',
    '.egbb-h{grid-template-columns:auto minmax(0,1fr);align-items:center;gap:16px}}',
    '@media(min-width:1100px){.eti-more .egbb-w{grid-column:1/-1}.eti-det .efit{margin-top:16px}}'].join('');
  (function(){var c=document.createElement('style');c.textContent=CSS;document.head.appendChild(c)})();

  /* ================= page ================= */
  var ES=(function(){try{var v=JSON.parse(localStorage.getItem('et_lang'));if(v==='es'||v==='en')return v==='es'}catch(_){}return /^es/i.test(navigator.language||'')})();
  var D={'Fits your vehicle':'Le queda a tu vehículo','Fits the front':'Va adelante','Fits the rear':'Va atrás','Bolt pattern matches':'Pernos coinciden','Change':'Cambiar','Size matches':'La medida coincide','This size does not fit':'Esta medida no le queda','Not a factory size':'No es medida de fábrica','For trailers only':'Solo para remolques',
    'See what fits your vehicle':'Mira lo que le queda a tu vehículo','Add it once. We mark every wheel that matches.':'Agrégalo una vez. Marcamos cada rin que coincide.','Add it once. We mark every tire in your size.':'Agrégalo una vez. Marcamos cada goma de tu medida.','Pick your vehicle':'Elige tu vehículo','Show what fits':'Ver lo que le queda','Your vehicle':'Tu vehículo','Show only matching wheels':'Ver solo rines que coinciden','Show only your size:':'Ver solo tu medida:','Your size is printed on the side of your tires.':'Tu medida está escrita en el costado de tus gomas.','We do not have the sizes for this vehicle on file. Our team can confirm the fit.':'No tenemos las medidas de este vehículo. Nuestro equipo puede confirmarlas.','Pick the one to use.':'Elige el que quieres usar.',
    'Add my vehicle':'Agregar mi vehículo','Use a vehicle from my account':'Usar un vehículo de mi cuenta','Enter another vehicle':'Escribir otro vehículo','Save to my account':'Guardar en mi cuenta','Your vehicles':'Tus vehículos','Pick the one to check.':'Elige el que quieres verificar.','Opening your account…':'Abriendo tu cuenta…','No vehicle is saved in your account yet.':'Todavía no hay vehículos guardados en tu cuenta.','Add it here, then save it to your account.':'Agrégalo aquí y guárdalo en tu cuenta.','We could not open your account right now.':'No pudimos abrir tu cuenta ahora.','Pick the exact model of your vehicle.':'Elige el modelo exacto de tu vehículo.','Saving…':'Guardando…','Saved to your account.':'Guardado en tu cuenta.','Already in your account.':'Ya está en tu cuenta.','Your account is full (10 vehicles). Remove one in My Account first.':'Tu cuenta está llena (10 vehículos). Quita uno en Mi Cuenta primero.','We could not save it right now. Please try again.':'No pudimos guardarlo ahora. Intenta de nuevo.',
    'Your version':'Tu versión','All versions':'Todas las versiones','Fitment data for this vehicle':'Datos de medidas de este vehículo','Bolt pattern':'Patrón de pernos','Center bore':'Diámetro central','Lug nuts':'Tuercas','Lug bolts':'Pernos','Lug torque':'Torque','Tire':'Goma','Wheel':'Rin','Pressure':'Presión','Front':'Adelante','Rear':'Atrás','Optional size':'Medida opcional','Factory wheels and tires':'Rines y gomas de fábrica','Fitment data: Wheel-Size.com. The sticker on the driver door has the final pressure.':'Datos: Wheel-Size.com. La etiqueta de la puerta del conductor tiene la presión final.',
    'Does this fit your vehicle?':'¿Le queda a tu vehículo?','Add your vehicle once. We check every wheel and tire you open.':'Agrega tu vehículo una vez. Revisamos cada rin y goma que abras.','Add your vehicle':'Agregar tu vehículo','Check fit':'Verificar','Change vehicle':'Cambiar vehículo','Remove':'Quitar','Cancel':'Cancelar','Year':'Año','Make':'Marca','Model':'Modelo','Loading…':'Cargando…',
    'Checking the fit for your':'Verificando la medida para tu','Fits your':'Le queda a tu','Fits the front of your':'Va adelante en tu','Fits the rear of your':'Va atrás en tu','Does not fit your':'No le queda a tu','Bolt pattern matches your':'El patrón de pernos coincide con tu','Size matches your':'La medida coincide con tu','Needs a fit check for your':'Necesita verificación para tu','Different rim size than your':'Rin de otra medida que tu','Not a listed size for your':'No es una medida listada para tu','Close in height, not a listed size for your':'Altura parecida, no es medida listada para tu',
    'Ask us to confirm the fit':'Pídenos confirmar la medida','See wheels with this bolt pattern':'Ver rines con este patrón de pernos','Listed sizes:':'Medidas listadas:','Based on factory specs for a stock vehicle. Lifted, lowered or modified? Ask us first.':'Según los datos de fábrica de un vehículo original. ¿Levantado, bajado o modificado? Pregúntanos primero.',
    'We could not check this vehicle right now. Our team can confirm the fit.':'No pudimos verificar este vehículo ahora. Nuestro equipo puede confirmar la medida.',
    'Pick the year, make and model.':'Elige año, marca y modelo.',
    'Good':'Bueno','Better':'Mejor','Best':'El mejor','Great price':'Buen precio','Name brand':'Marca conocida','Top brand':'Marca líder','for all 4':'el juego de 4','each, installation included':'c/u, instalación incluida','Call for price':'Llama para precio','Quote package':'Cotizar paquete','Quote this option':'Cotizar esta opción',
    'We will find one for you':'Te la conseguimos','No tire in this group is listed for this wheel right now. Ask us and we will price one.':'No hay goma de este grupo listada para este rin ahora. Pregúntanos y te damos precio.',
    'Tire size':'Medida de goma','Finding tires…':'Buscando gomas…','In stock today':'En existencia hoy','Ready in 1-2 days':'Lista en 1-2 días','Ships in 3-5 days':'Se envía en 3-5 días','In stock':'En existencia','Low stock':'Pocas piezas',
    'This is a UTV wheel. Tell us your machine and we will match three tires to it.':'Este rin es para UTV. Dinos cuál tienes y te combinamos tres gomas.','Factory size for your':'Medida de fábrica para tu','Close to the factory height of your':'Altura parecida a la de fábrica de tu','A common size for this wheel. Add your vehicle above to see its size.':'Medida común para este rin. Agrega tu vehículo arriba para ver la suya.','A common size for this wheel. Our team confirms the size for your vehicle.':'Medida común para este rin. Nuestro equipo confirma la medida para tu vehículo.','A common size for this wheel.':'Medida común para este rin.','Common sizes for this wheel. Our team confirms the size for your vehicle.':'Medidas comunes para este rin. Nuestro equipo confirma la medida para tu vehículo.','Try again':'Intentar de nuevo','Tire prices did not load.':'No cargaron los precios de gomas.'};
  document.addEventListener('et:lang',function(e){if(!LS.length||!e.detail||!e.detail.lang)return;ES=e.detail.lang==='es';node=null;draw();LS.forEach(function(x){x.render()})});
  function T(s){return ES&&D[s]||s}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function m2(n){return '$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
  function ls(k,v){try{if(arguments.length>1){if(v==null)localStorage.removeItem(k);else localStorage.setItem(k,JSON.stringify(v));return null}return JSON.parse(localStorage.getItem(k))}catch(_){return null}}
  function line(x){var a=x[0],b=x[1],c=x[2],E=ES;switch(a){
    case 'trailer':return E?'Es solo para remolques. No es para carros ni camionetas.':'Made for trailers only, not for cars or trucks.';
    case 'nobolt':return E?'No tenemos el patrón de pernos de este vehículo en archivo.':'We do not have this vehicle\'s bolt pattern on file.';
    case 'nosize':return E?'No tenemos las medidas de goma de este vehículo en archivo.':'We do not have this vehicle\'s tire sizes on file.';
    case 'blank':return E?'Este rin se perfora a la medida. Tu vehículo usa '+b+'.':'This wheel is drilled to order. Your vehicle uses '+b+'.';
    case 'bolt-no':return E?'Tu vehículo usa '+b+'. Este rin es '+c+'.':'Your vehicle uses '+b+'. This wheel is '+c+'.';
    case 'bolt-ok':return E?'Patrón de pernos '+b+': coincide.':'Bolt pattern '+b+': matches.';
    case 'bolt-some':return E?'Las versiones de este vehículo usan '+b+'. Confirma cuál tienes.':'Versions of this vehicle use '+b+'. Confirm which one you have.';
    case 'hub-no':return E?'El centro del rin ('+b+' mm) es más pequeño que el de tu vehículo ('+c+' mm).':'The wheel\'s center opening ('+b+' mm) is smaller than your vehicle\'s hub ('+c+' mm).';
    case 'hub-ok':return E?'Diámetro central: entra en tu vehículo.':'Center bore: clears your vehicle\'s hub.';
    case 'hub-ring':return E?'Diámetro central: '+b+' mm entra en tu vehículo ('+c+' mm). Lleva aros centradores.':'Center bore: '+b+' mm clears your vehicle\'s '+c+' mm hub. Use hub rings.';
    case 'hub-check':return E?'Falta confirmar el diámetro central.':'Center bore still to confirm.';
    case 'small':return E?b+'" es más pequeño que el rin de fábrica ('+c+'"). Hay que confirmar que libre los frenos.':b+'" is smaller than the factory wheel ('+c+'"). Brake clearance has to be confirmed.';
    case 'brake':return E?'Algunas versiones solo traen rines de '+b+'" o más. Hay que confirmar que este libre los frenos.':'Some versions only come with '+b+'" or larger wheels. Brake clearance has to be confirmed.';
    case 'big':return E?b+'" es más de 2" mayor que el rin de fábrica más grande ('+c+'"). Hay que confirmar la goma y el espacio.':b+'" is more than 2" over the largest factory wheel ('+c+'"). Tire choice and clearance have to be confirmed.';
    case 'dia-ok':return E?'Diámetro de '+b+'": dentro de lo normal.':b+'" diameter: within the normal range.';
    case 'out':return E?'Sale unas '+b+'" más que el rin de fábrica. '+(b>=1?'Puede necesitar recorte o suspensión levantada.':'Hay que confirmar el espacio.'):'Sits about '+b+'" farther out than factory. '+(b>=1?'It may need trimming or a lift.':'Clearance has to be confirmed.');
    case 'in':return E?'Entra unas '+b+'" más que el rin de fábrica. Hay que confirmar el espacio con la suspensión.':'Sits about '+b+'" farther in than factory. Suspension clearance has to be confirmed.';
    case 'pos-ok':return E?'Ancho y offset: cerca de la posición de fábrica.':'Width and offset: close to the factory position.';
    case 'pos-check':return E?'Falta confirmar ancho y offset.':'Width and offset still to confirm.';
    case 'size-oe':return E?b+' es una medida de fábrica.':b+' is a factory size.';
    case 'size-opt':return E?b+' es una medida opcional listada.':b+' is a listed optional size.';
    case 'front':return E?'Tu vehículo usa otra medida atrás.':'Your vehicle uses a different size in the rear.';
    case 'rear':return E?'Tu vehículo usa otra medida adelante.':'Your vehicle uses a different size in the front.';
    case 'mixed':return E?'Algunas versiones usan medidas distintas adelante y atrás.':'Some versions use different front and rear sizes.';
    case 'load':return E?'El índice de carga de esta goma es '+b+'. La lista de fábrica llega a '+c+', así que hay que confirmarlo.':'This tire\'s load index is '+b+'. Factory listings go up to '+c+', so it has to be confirmed.';
    case 'load-ask':return E?'Falta confirmar el índice de carga. La lista de fábrica llega a '+b+'.':'Load index still to confirm. Factory listings go up to '+b+'.';
    case 'load-ok':return E?'Índice de carga '+b+': cumple con la lista de fábrica.':'Load index '+b+': meets the factory listing.';
    case 'speed-ok':return E?'Índice de velocidad '+b+': cumple con la lista de fábrica.':'Speed rating '+b+': meets the factory listing.';
    case 'speed-some':return E?'Algunas versiones piden un índice de velocidad mayor que '+b+'. Elige tu versión.':'Some versions need a higher speed rating than '+b+'. Pick your version.';
    case 'speed':return E?'Índice de velocidad '+b+': menor que el de la lista de fábrica, así que hay que confirmarlo.':'Speed rating '+b+': lower than the factory listing, so it has to be confirmed.';
    case 'rim-no':return E?'Esta goma es para un rin de '+b+'". Los rines listados son de '+c+'". Solo sirve si cambiaste los rines.':'This tire is for a '+b+'" wheel. Listed wheels are '+c+'". It only works if you have changed wheels.';
    case 'near':return E?b+' mide casi lo mismo de alto que una medida de fábrica. Hay que confirmar el espacio.':b+' is within 3% of a factory size in height. Clearance has to be confirmed.';
    case 'size-no':return E?b+' no es de fábrica y cambia la altura más de 3%.':b+' is not a factory size and changes the height by more than 3%.'}return ''}
  var HEAD={yes:'Fits your',front:'Fits the front of your',rear:'Fits the rear of your',no:'Does not fit your',bolts:'Bolt pattern matches your',match:'Size matches your',check:'Needs a fit check for your',ask:'Needs a fit check for your',rim:'Different rim size than your',size:'Not a listed size for your',near:'Close in height, not a listed size for your'};

  /* ---------- the saved vehicle. et_vehicle is the finder's own last search; it is read here, never written, so the finders keep opening the way they do ---------- */
  var KEY='et_garage',LS=[],X=null,box=null,gbox=null,fits={},open=false,node=null,cur={};
  function clean(v){return v&&v.year&&v.make&&v.model?{year:String(v.year),make:String(v.make),model:String(v.model),version:v.version?String(v.version):'',acct:v.acct?1:0,saved:v.saved?1:0}:null}
  function veh(){var g=ls(KEY);if(g&&g.acct&&!sig()&&!ses()){ls(KEY,null);ls('et_fit',null);g=null}/* signed out of My Account: their vehicle goes too */
    if(g&&g.off)return null;return clean(g)||clean(ls('et_vehicle'))}
  function same(a,b){return !!a&&!!b&&[a.year,a.make,a.model].join('|').toLowerCase()===[b.year,b.make,b.model].join('|').toLowerCase()}
  function name(v){return v?[v.year,v.make,v.model].join(' '):''}
  function long(v){return name(v)+(v.version?' ('+v.version+')':'')}
  function get(u){var c=window.AbortController?new AbortController():null,t=c?setTimeout(function(){c.abort()},15000):0;return fetch(u,{credentials:'omit',signal:c?c.signal:undefined,headers:{Accept:'application/json'}}).then(function(r){clearTimeout(t);if(!r.ok)throw new Error('HTTP '+r.status);return r.json()})}
  function q(o){return Object.keys(o).filter(function(k){return o[k]!=null&&o[k]!==''}).map(function(k){return k+'='+encodeURIComponent(o[k])}).join('&')}
  /* factory data for a vehicle; kept a week on this device */
  function data(v){var k=name(v).toLowerCase();if(fits[k])return fits[k];var c=ls('et_fit');if(c&&c.k===k&&Date.now()-c.at<6048e5&&c.f&&c.f.versions)return fits[k]=Promise.resolve(c.f);
    var u=X.api+'/sizes/?'+q({year:v.year,make:v.make,model:v.model,factoryOnly:1,versions:1}),wait=function(){return new Promise(function(r){setTimeout(r,1500)})};
    /* the fitment source can be slow on the first ask for a vehicle: ask once more before giving up */
    return fits[k]=get(u).then(function(j){return j&&j.busy?wait().then(function(){return get(u)}):j},function(){return wait().then(function(){return get(u)})}).then(function(j){if(j&&j.busy)throw new Error('busy');var f=(j&&j.found&&j.factory)||null;if(f)ls('et_fit',{k:k,at:Date.now(),f:f});return f}).catch(function(e){delete fits[k];throw e})}

  /* ---------- the shopper's My Extreme Tires account (account.extremetires.com). Same sign-in marks as the checkout (page.checkout.liquid acct()):
     et-acct-s = the session, et-acct-co = it came from the account site, so it ends when the member mark (cookie et_member) is gone. ---------- */
  var ACC='https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/account',MY='https://account.extremetires.com/',acct=null,msg=null,pre=null,back=null,code='';
  function sig(){return /(?:^|;\s*)et_member=1/.test(document.cookie)}
  function out(){try{localStorage.removeItem('et-acct-s');localStorage.removeItem('et-acct-co')}catch(_){}}
  function ses(){try{if(localStorage.getItem('et-acct-co')&&!sig())out();return (/[0-9a-f]{64}/.exec(localStorage.getItem('et-acct-s')||'')||[''])[0]}catch(_){return ''}}
  function post(b){var c=window.AbortController?new AbortController():null,t=c?setTimeout(function(){c.abort()},15000):0;return fetch(ACC,{method:'POST',credentials:'omit',signal:c?c.signal:undefined,headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){clearTimeout(t);return r.json()})}
  /* back from My Account: the one-time code is taken out of the address at once, and only used when this tab asked for it */
  (function(){var m=/^#h=([0-9a-f]{64})$/.exec(location.hash||'');try{back=JSON.parse(sessionStorage.getItem('et_fit_back'));sessionStorage.removeItem('et_fit_back')}catch(_){}
    if(m&&back&&/^\/pages\//.test(back.u||'')&&back.u!==location.pathname+location.search){var u=back.u;back.u='';try{sessionStorage.setItem('et_fit_back',JSON.stringify(back));location.replace(u+location.hash);return}catch(_){}}
    if(m)try{history.replaceState(history.state,'',location.pathname+location.search)}catch(_){}
    if(m&&back&&Date.now()-back.t<36e5)code=m[1];else back=null})();
  function go(what){acct={st:'load'};open=false;node=null;draw();var on=/^\/pages\//.test(location.pathname);
    /* from a list: back to the same list with the same filters. The account only ever sends people to /pages/wheels or /pages/tires; u stays in this tab */
    try{sessionStorage.setItem('et_fit_back',JSON.stringify({what:what,t:Date.now(),p:X.type,u:X.list&&on?location.pathname+location.search:''}))}catch(_){}
    location.assign(MY+'?src=fit&p='+X.type+(X.list?'':'&sku='+encodeURIComponent(X.sku()))+(ES?'&lang=es':''))}
  window.addEventListener('pageshow',function(e){if(e.persisted&&acct){acct=null;draw()}});
  function resume(){var c=code,w=back.what,me=acct={st:'load'};code='';back=null;draw();if(box)box.scrollIntoView({block:'center'});
    post({a:'carry_in',code:c}).then(function(j){if(j&&j.ok&&/^[0-9a-f]{64}$/.test(j.session||'')){localStorage.setItem('et-acct-s',j.session);localStorage.setItem('et-acct-co','1')}}).catch(function(){}).then(function(){if(acct!==me)return;if(w==='save'){acct=null;keep(1)}else mine(1)})}
  /* the account's vehicles, asked for on every tap and kept in memory only. back1 = just signed in, so never send them there twice */
  function mine(back1){var s=ses();if(!s){if(!back1)return go('pick');acct={st:'err'};draw();return}
    var me=acct={st:'load'};open=false;node=null;draw();
    post({a:'me',s:s}).then(function(j){if(acct!==me)return;if(j&&j.error==='signed_out'){out();if(!back1)return go('pick')}if(!j||!j.ok||!j.me)throw new Error('me');
      acct={st:'list',list:cars(j.me.my_vehicles,j.me.vehicles)};if(acct.list.length===1)return take(0);draw();focusBox()}).catch(function(){if(acct===me){acct={st:'err'};draw();focusBox()}})}
  function take(i){var c=acct&&acct.list&&acct.list[i];if(!c)return;var v={year:c.year,make:c.make,model:c.model,acct:1};
    function pickIt(){acct=null;pre=v;open=true;node=null;draw()}
    if(!v.year)return pickIt();
    var me=acct={st:'load',v:v};draw();
    data(v).then(function(f){if(f)return f;/* not under this name: the one model of the list it can only be */
      return get(X.api+'/vehicle/?'+q({year:v.year,make:v.make})).then(function(j){var m=matchModel(v.model,j&&j.models);if(!m)return null;var n={year:v.year,make:v.make,model:m,acct:1};return data(n).then(function(f){if(f)v=n;return f})})})
      .then(function(f){if(acct!==me)return;if(!f)return pickIt();var t=c.trim&&(f.versions||[]).filter(function(x){return x.name===c.trim||x.name.slice(0,60).trim()===c.trim})[0];if(t)v.version=t.name;save(v);focusBox()},function(){if(acct===me)save(v)})}
  /* the vehicle the shopper entered -> their account */
  function keep(back1){var v=veh(),s=ses(),k;if(!v)return;if(!s){if(!back1)return go('save');msg={k:key(v),t:'We could not save it right now. Please try again.',bad:1};draw();return}
    k=key(v);var me=msg={k:k,t:'Saving…'};draw();
    function done(t,bad){if(msg!==me)return;msg={k:k,t:t,bad:bad};if(!bad){var n=veh();if(n&&key(n)===k)put(n,1)}draw()}
    post({a:'me',s:s}).then(function(j){if(j&&j.error==='signed_out'){out();if(!back1&&msg===me)return go('save')}if(!j||!j.ok||!j.me)throw new Error('me');
      if(cars(j.me.my_vehicles,j.me.vehicles).some(function(c){return carKey(c)===carKey(nice(v))}))return done('Already in your account.');
      return post({a:'vehicle_add',s:s,vehicle:{year:v.year,make:v.make,model:v.model,trim:(v.version||'').slice(0,60).trim()}}).then(function(a){
        if(a&&a.ok)done('Saved to your account.');else if(a&&a.error==='duplicate')done('Already in your account.');else if(a&&a.error==='too_many')done('Your account is full (10 vehicles). Remove one in My Account first.',1);else throw new Error('add')})
    }).catch(function(){done('We could not save it right now. Please try again.',1)})}
  function focusBox(){var e=box&&box.querySelector('.efit-m button,.efit');if(e){if(e.tagName!=='BUTTON')e.tabIndex=-1;e.focus({preventScroll:true})}}
  function panel(){var a=acct,h=function(t){return '<b class="efit-h">'+esc(T(t))+'</b>'};
    if(a.st==='load')return '<div class="efit" role="status"><b class="efit-h">'+(a.v?esc(T('Checking the fit for your')+' '+name(a.v))+'…':esc(T('Opening your account…')))+'</b></div>';
    if(a.st==='err')return '<div class="efit efit--ask" role="alert">'+h('We could not open your account right now.')+'<div class="efit-b">'+btn('mine','Try again','etf-btn etf-btn--ghost')+btn('open','Enter another vehicle','efit-l')+btn('close','Cancel','efit-l')+'</div></div>';
    if(!a.list.length)return '<div class="efit efit--ask" role="status">'+h('No vehicle is saved in your account yet.')+'<p>'+esc(T('Add it here, then save it to your account.'))+'</p><div class="efit-b">'+btn('open','Add your vehicle','etf-btn etf-btn--red')+btn('close','Cancel','efit-l')+'</div></div>';
    return '<div class="efit efit--ask">'+h('Your vehicles')+'<p>'+esc(T(X.list?'Pick the one to use.':'Pick the one to check.'))+'</p><div class="efit-m">'+a.list.map(function(v,i){return '<button type="button" data-fit-pick="'+i+'" translate="no"><span>'+esc(name(v))+(v.nick||v.trim?'<small>'+esc([v.nick,v.trim].filter(Boolean).join(' · '))+'</small>':'')+'</span></button>'}).join('')+'</div><div class="efit-b">'+btn('open','Enter another vehicle','efit-l')+btn('close','Cancel','efit-l')+'</div></div>'}

  function btn(a,t,cls){return '<button type="button" class="'+cls+'" data-fit-'+a+'>'+esc(T(t))+'</button>'}
  function ask(v,why){return X.cta('quote',T('Ask us to confirm the fit'),'Please confirm fitment for my '+long(v)+': '+X.line()+(why?' · '+why:''),'etf-btn--ghost')}
  function form(v){var F=['year','make','model'],L={year:'Year',make:'Make',model:'Model'};
    return '<form class="efit-f" novalidate><div class="efit-s">'+F.map(function(k){return '<label><span>'+esc(T(L[k]))+'</span><select name="'+k+'" disabled><option value="">'+esc(T(L[k]))+'</option></select></label>'}).join('')+'</div><p class="efit-e" role="alert" hidden></p><div class="efit-b"><button type="submit" class="etf-btn etf-btn--red">'+esc(T(X.list?'Show what fits':'Check fit'))+'</button>'+btn('mine',sig()||ses()?'Add my vehicle':'Use a vehicle from my account','efit-l')+btn('close','Cancel','efit-l')+'</div></form>'}
  function links(v){var say=msg&&msg.k===key(v)?msg:null,mineOk=v.acct||(v.saved&&(sig()||ses()));
    return '<div class="efit-b">'+btn('open',X.list?'Change':'Change vehicle','efit-l')+(mineOk||(say&&!say.bad)?'':btn('keep','Save to my account','efit-l'))+btn('clear','Remove','efit-l')+'</div>'+(say?'<p class="efit-n" role="status">'+esc(T(say.t))+'</p>':'')}
  function start(h,p){return '<div class="efit efit--ask efit--row'+(X.list?' efit--bar':'')+'"><div><b class="efit-h">'+esc(T(h))+'</b><p>'+esc(T(p))+'</p></div><div class="efit-b">'+(sig()||ses()?btn('mine','Add my vehicle','etf-btn etf-btn--red')+btn('open','Enter another vehicle','efit-l'):btn('open','Add your vehicle','etf-btn etf-btn--ghost')+btn('mine','Use a vehicle from my account','efit-l'))+'</div></div>'}
  function draw(){if(!box)return;var v=veh(),h='';
    if(X.list)LS.forEach(function(x){if(x!==X)bar(x)});
    /* UTV wheels: the vehicle lists are cars and trucks only */
    else if(X.type==='wheel'&&kindOf(X.item().size||{})==='utv'){box.innerHTML='';return}
    if(open){h='<div class="efit efit--ask"><b class="efit-h">'+esc(T(X.list?'Pick your vehicle':'Does this fit your vehicle?'))+'</b>'+(pre?'<p>'+esc(T('Pick the exact model of your vehicle.'))+'</p>':'')+form(v)+'</div>';/* a repaint (live price arriving) must not wipe what the shopper already picked */
      if(node){box.innerHTML='';box.appendChild(node);return}box.innerHTML=h;node=box.firstChild;fill(pre||v);return}
    node=null;
    if(acct){box.innerHTML=panel();return}
    if(X.list){bar(X);return}
    if(!v){box.innerHTML=start('Does this fit your vehicle?','Add your vehicle once. We check every wheel and tire you open.');return}
    if(cur.k!==key(v)){cur={k:key(v)};var mine=cur;box.innerHTML='<div class="efit"><b class="efit-h">'+esc(T('Checking the fit for your')+' ')+esc(name(v))+'…</b></div>';
      data(v).then(function(f){mine.f=f},function(){}).then(function(){if(cur===mine){mine.done=1;draw()}});return}
    if(!cur.done){box.innerHTML='<div class="efit"><b class="efit-h">'+esc(T('Checking the fit for your')+' ')+esc(name(v))+'…</b></div>';return}
    if(!cur.f){box.innerHTML='<div class="efit efit--check"><b class="efit-h">'+esc(T('Needs a fit check for your')+' '+name(v))+'</b><p>'+esc(T('We could not check this vehicle right now. Our team can confirm the fit.'))+'</p>'+ask(v)+links(v)+'</div>';return}
    var f=pickVersion(cur.f,v.version),r=X.type==='tire'?tireFit(X.item(),f,X.specs()):wheelFit(X.item(),X.specs(),f),more='';
    /* the full specs are still loading: the center bore and load index are in them */
    if(!X.ready()&&r.s!=='no'){box.innerHTML='<div class="efit"><b class="efit-h">'+esc(T('Checking the fit for your')+' ')+esc(name(v))+'…</b></div>';return}
    if(X.type==='tire'&&r.s!=='yes'&&r.sizes&&r.sizes.length)more='<p class="efit-z"><b>'+esc(T('Listed sizes:'))+'</b> '+r.sizes.map(function(z){return '<a href="/pages/tires?tf='+encodeURIComponent('z:'+z)+'">'+esc(z)+'</a>'}).join(' ')+'</p>';
    if(X.type==='wheel'&&r.s==='no'){var b0=(f.bolts&&f.bolts[0]||f.bolt||'').toUpperCase();if(b0)more='<p class="efit-z"><a href="/pages/wheels?wf='+encodeURIComponent('z:||'+b0)+'">'+esc(T('See wheels with this bolt pattern'))+' ('+esc(b0)+')</a></p>'}
    box.innerHTML='<div class="efit efit--'+r.s+'" role="status"><b class="efit-h">'+esc(T(HEAD[r.h]))+' '+esc(name(v))+'</b>'+versions(cur.f,f)+'<ul>'+r.l.map(function(x){return '<li>'+esc(line(x))+'</li>'}).join('')+'</ul>'+more+(r.s==='yes'?'':r.s==='check'?ask(v):'')+'<p class="efit-n">'+esc(T('Based on factory specs for a stock vehicle. Lifted, lowered or modified? Ask us first.'))+'</p>'+sheet(f)+links(v)+'</div>';
    var dt=box.querySelector('.efit-d');if(dt)dt.addEventListener('toggle',function(){shown=dt.open});
    if(refocus){refocus=false;var vs=box.querySelector('[data-fit-version]');if(vs)vs.focus({preventScroll:true})}}
  var shown=false,refocus=false;
  function versions(all,f){var a=all.versions||[];if(a.length<2)return '';
    return '<label class="efit-v"><span>'+esc(T('Your version'))+'</span><select data-fit-version><option value="">'+esc(T('All versions'))+'</option>'+a.map(function(x){return '<option translate="no" value="'+esc(x.name)+'"'+(x.name===f.version?' selected':'')+'>'+esc(x.name)+'</option>'}).join('')+'</select></label>'}
  /* everything the fitment source has on this vehicle */
  function sheet(f){var vs=(f.versions||[]).filter(function(v){return !f.version||v.name===f.version});if(!vs.length)return '';
    function uniq(k,fn){return vs.map(function(v){return v[k]&&fn(v[k])}).filter(function(x,i,a){return x&&a.indexOf(x)===i}).join(' / ')}
    var bolt=/bolts/i.test(vs[0].lug||''),rows=[['Bolt pattern',uniq('bolt',function(x){return x.toUpperCase()})],['Center bore',uniq('hub',function(x){return x+' mm'})],[bolt?'Lug bolts':'Lug nuts',uniq('lug',function(x){return x.replace(/\s*lug (nuts|bolts)/i,'')})],['Lug torque',uniq('torque',function(x){var m=/([\d.]+)\s*Nm\s*\((\d+)/.exec(x);return m?m[2]+' ft-lb ('+m[1]+' Nm)':x})]].filter(function(r){return r[1]});
    function side(s,l){return s?{t:(l?'<i>'+esc(T(l))+'</i> ':'')+esc(s.tire)+(s.load?' '+esc(s.load+(s.speed||'')):''),w:s.d?esc(s.d+'x'+s.w+(s.et!=null?' '+(s.et>0?'+':'')+Math.round(s.et):'')):'',p:s.psi?esc(s.psi+' psi'):''}:null}
    var a=setups(f).slice(0,24),psi=a.filter(function(x){return x.front.psi}).length*2>=a.length;
    function row(y,opt,more){return '<tr'+(more?' class="efit-r"':'')+'><td>'+y.t+(opt?'<small>'+esc(T('Optional size'))+'</small>':'')+'</td><td>'+(y.w||'–')+'</td>'+(psi?'<td>'+(y.p||'–')+'</td>':'')+'</tr>'}
    return '<details class="efit-d"'+(shown?' open':'')+'><summary>'+esc(T('Fitment data for this vehicle'))+'</summary><dl>'+rows.map(function(r){return '<div><dt>'+esc(T(r[0]))+'</dt><dd>'+esc(r[1])+'</dd></div>'}).join('')+'</dl>'+
      (a.length?'<table><caption>'+esc(T('Factory wheels and tires'))+'</caption><thead><tr><th scope="col">'+esc(T('Tire'))+'</th><th scope="col">'+esc(T('Wheel'))+'</th>'+(psi?'<th scope="col">'+esc(T('Pressure'))+'</th>':'')+'</tr></thead><tbody>'+a.map(function(x){return x.rear?row(side(x.front,'Front'))+row(side(x.rear,'Rear'),!x.oe,1):row(side(x.front),!x.oe)}).join('')+'</tbody></table>':'')+
      '<p class="efit-n">'+esc(T('Fitment data: Wheel-Size.com. The sticker on the driver door has the final pressure.'))+'</p></details>'}
  function key(v){return name(v).toLowerCase()}
  function pickedKey(v){return key(v)+'|'+(v.version||'')}

  /* year -> make -> model, from the same lists as the wheel finder */
  function fill(v){var f=box.querySelector('form');if(!f)return;var s={year:f.elements.year,make:f.elements.make,model:f.elements.model},K=['year','make','model'],R2={year:'years',make:'makes',model:'models'};
    function load(i,keep){var k=K[i],el=s[k],p={};for(var j=0;j<i;j++)p[K[j]]=s[K[j]].value;for(j=i;j<3;j++){s[K[j]].innerHTML='<option value="">'+esc(T(j===i?'Loading…':{year:'Year',make:'Make',model:'Model'}[K[j]]))+'</option>';s[K[j]].disabled=true}
      return get(X.api+'/vehicle/'+(i?'?'+q(p):'')).then(function(j){return (j&&j[R2[k]])||[]}).catch(function(){if(k!=='year')return [];for(var y=new Date().getFullYear()+1,a=[];y>=1990;y--)a.push(y);return a}).then(function(l){
        if(!el.isConnected)return;if(k==='year')l=l.slice().sort(function(a,b){return b-a});el.innerHTML='<option value="">'+esc(T({year:'Year',make:'Make',model:'Model'}[k]))+'</option>'+l.map(function(x){x=String(x);return '<option value="'+esc(x)+'"'+(keep&&x.toLowerCase()===String(keep).toLowerCase()?' selected':'')+'>'+esc(x)+'</option>'}).join('');el.disabled=false;
        if(keep&&el.value&&i<2&&v)return load(i+1,v[K[i+1]])})}
    K.forEach(function(k,i){s[k].addEventListener('change',function(){if(i<2&&s[k].value)load(i+1);else if(i<2)for(var j=i+1;j<3;j++){s[K[j]].value='';s[K[j]].disabled=true}})});
    load(0,v&&v.year);
    f.addEventListener('submit',function(e){e.preventDefault();var n={year:s.year.value,make:s.make.value,model:s.model.value},er=f.querySelector('.efit-e');if(!clean(n)){er.hidden=false;er.textContent=T('Pick the year, make and model.');(s[!n.year?'year':!n.make?'make':'model']).focus();return}
      if(pre&&alnum(pre.year)===alnum(n.year)&&alnum(pre.make)===alnum(n.make))n.acct=1;/* their own vehicle, only the model name was picked */
      save(n)})}
  function put(n,saved){ls(KEY,{year:n.year,make:n.make,model:n.model,version:n.version||'',acct:n.acct?1:0,saved:saved||n.saved?1:0,at:Date.now()})}
  function save(n){if(n)put(n);else ls(KEY,{off:1});open=false;acct=null;pre=null;msg=null;cur={};draw();if(X.changed)X.changed();LS.forEach(lload);G={};gdraw()}
  document.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('[data-fit-open],[data-fit-close],[data-fit-clear],[data-fit-mine],[data-fit-pick],[data-fit-keep],[data-fit-only],[data-fit-size],[data-gbb-retry]');if(!t)return;
    if(LS.length){var l=LS.filter(function(x){return x.box.contains(t)})[0];if(!l)return;if(t.hasAttribute('data-fit-only')||t.hasAttribute('data-fit-size')){tap(l,t);return}
      if(l!==X){if(open||acct){open=false;acct=null;pre=null;node=null}X=l;box=l.box}}
    if(t.hasAttribute('data-fit-mine')){pre=null;mine();return}if(t.hasAttribute('data-fit-pick')){take(+t.getAttribute('data-fit-pick'));return}if(t.hasAttribute('data-fit-keep')){keep();return}
    if(t.hasAttribute('data-fit-open')){acct=null;pre=null;node=null;open=true;draw();var s=box.querySelector('select');if(s)setTimeout(function(){s.focus()},400)}else if(t.hasAttribute('data-fit-close')){open=false;acct=null;pre=null;draw()}else if(t.hasAttribute('data-fit-clear'))save(null);else{G={};near=1;gdraw()}});

  /* ================= the wheel and tire lists =================
     x = one finder (et-finder.js FX): list, type 'wheels'|'tires', api, box (the bar above the results), S (its state), search(reset), render(), size('275/65R18'|'') */
  function kind(x){return x.type==='tires'?'tire':'wheel'}
  function lload(x){var v=veh(),k=v?pickedKey(v):'';if(x.k===k)return;var had=x.k!=null,on=had&&x.f&&pressed(x);x.k=k;x.f=null;x.st=v?'load':'';
    function done(){if(x.k!==k)return;x.st=x.f?'ok':v?'none':'';draw();
      /* the "only matching" filter follows the vehicle; without a vehicle it goes away */
      if(on){if(kind(x)==='wheel'){only(x,x.f?boltsOf(x.f):[]);x.search(true)}else x.size('')}else if(had||v)x.render()}
    if(!v){done();return}
    draw();data(v).then(function(f){if(x.k===k&&f)x.f=pickVersion(f,v.version)},function(){}).then(done)}
  function only(x,b){if(b.length)x.S.f.boltPattern=b.slice();else delete x.S.f.boltPattern}
  function curSize(x){var z=x.S.size||{};return x.S.mode==='size'&&z.width&&z.aspectRatio&&z.diameter?z.width+'/'+z.aspectRatio+'R'+z.diameter:''}
  function pressed(x){if(!x.f)return '';if(kind(x)==='tire'){var z=curSize(x);return z&&sizesOf(x.f).some(function(t){return t.z===z})?z:''}
    var b=boltsOf(x.f),c=x.S.f.boltPattern||[];return b.length&&b.length===c.length&&b.every(function(y){return c.indexOf(y)>-1})?'1':''}
  function tap(x,t){var on=t.getAttribute('aria-pressed')==='true';if(t.hasAttribute('data-fit-size')){x.size(on?'':t.getAttribute('data-fit-size'))}else{only(x,on?[]:boltsOf(x.f));x.search(true)}sync(x)}
  /* the buttons follow the finder's own filters, however those were changed */
  function sync(x){var p=pressed(x);[].forEach.call(x.box.querySelectorAll('[data-fit-only],[data-fit-size]'),function(b){b.setAttribute('aria-pressed',String(!!p&&(b.hasAttribute('data-fit-only')||b.getAttribute('data-fit-size')===p)))})}
  function bar(x){var v=veh(),w=kind(x)==='wheel',c='',b,z;
    if(!v){var o=X;X=x;x.box.innerHTML=start('See what fits your vehicle',w?'Add it once. We mark every wheel that matches.':'Add it once. We mark every tire in your size.');X=o;return}
    if(x.st==='load')c='<p role="status">'+esc(T('Loading…'))+'</p>';
    else if(w&&(b=boltsOf(x.f)).length)c='<div class="efit-c"><button type="button" data-fit-only aria-pressed="false"><span>'+esc(T('Show only matching wheels'))+'</span><small translate="no">'+esc(b.join(' / '))+'</small></button></div>';
    else if(!w&&(z=sizesOf(x.f)).length)c='<p>'+esc(T('Show only your size:'))+'</p><div class="efit-c">'+z.map(function(t){return '<button type="button" data-fit-size="'+esc(t.z)+'" aria-pressed="false"><span translate="no">'+esc(t.z)+'</span>'+(t.at?'<small>'+esc(T(t.at==='front'?'Front':'Rear'))+'</small>':'')+'</button>'}).join('')+'</div>'+(z.length>1?'<p class="efit-n">'+esc(T('Your size is printed on the side of your tires.'))+'</p>':'');
    else c='<p>'+esc(T('We do not have the sizes for this vehicle on file. Our team can confirm the fit.'))+'</p>';
    x.box.innerHTML='<div class="efit efit--bar"><b class="efit-h"><i>'+esc(T('Your vehicle'))+'</i><span translate="no">'+esc(long(v))+'</span></b>'+links(v)+c+'</div>';sync(x)}
  function list(x){LS.push(x);if(!X){X=x;box=x.box}
    x.best=function(a){return x.f?bestFirst(kind(x),a,x.f):a};
    x.badge=function(a){var r=x.f&&cardFit(kind(x),a,x.f);return r?'<span class="etf-fit etf-fit--'+r.s+'">'+esc(T(r.t))+'</span>':''};
    x.sync=function(){sync(x)};
    lload(x);draw();
    if(code&&(!back||!back.p||back.p===x.type)){X=x;box=x.box;resume()}}
  /* a vehicle picked on a product page in another tab, or before coming back with the back button */
  function again(){if(LS.length&&!open&&!acct)LS.forEach(lload)}
  window.addEventListener('pageshow',function(e){if(e.persisted)again()});window.addEventListener('storage',function(e){if(e.key===KEY)again()});document.addEventListener('et:vehicle',function(){setTimeout(again,0)});/* the home page search box */

  /* ================= Good / Better / Best ================= */
  var G={},near=0,io=null,LAB=[['Good','Great price'],['Better','Name brand'],['Best','Top brand']];
  function atd(c){function pg(n){return get(X.tapi+'/search/?'+q({type:'tire',width:c.w,aspectRatio:c.a,diameter:c.d,sortField:'price',sortOrder:'asc',page:n,pageSize:48}))}
    return pg(1).then(function(j){var a=j.items||[];return j.total>48?pg(2).then(function(k){return a.concat(k.items||[])},function(){return a}):a})}
  /* the wheel supplier's own tires (no online price): used for wide lifted wheels, and when the live-priced list has no tire for a tier */
  function wp(s){var o={diameter:s.diameter,rimWidth:s.width,boltPattern:/BLANK/i.test(s.boltPattern||'')?'':s.boltPattern,offset:s.offset,pageSize:12},rw=num(s.width)||0;
    function pg(n){o.page=n;return get(X.api+'/tires-for-wheel/?'+q(o))}
    return pg(1).then(function(j){var a=j.items||[],n=Math.min(6,Math.ceil((j.total||0)/12)),r=[];for(var i=2;i<=n;i++)r.push(pg(i).then(function(k){return k.items||[]},function(){return []}));return Promise.all(r).then(function(l){l.forEach(function(x){a=a.concat(x)});return a})})
      .then(function(a){return a.filter(function(t){var z=t.fit||{},w=num((t.size||{}).width);if(!usable(t)||!inStock(t)||/^(call|out)/.test((t.stock||{}).status))return false;if(z.size)return !needsLT(s);return w>=rw-.5&&w<=rw+4.5&&w>=10.5&&w<20}).map(function(t){var z=t.fit||{};t.__z=z.size||(z.overallDiameter+'x'+num(t.size.width).toFixed(2)+'R'+s.diameter);return t})})}
  function wpPick(a,p){p=p.slice();var by={};a.forEach(function(t){(by[t.__z]=by[t.__z]||[]).push(t)});var bz=null,n=-1;Object.keys(by).forEach(function(z){var h={};by[z].forEach(function(t){h[tier(t.brand)]=1});var c=Object.keys(h).length*10+Math.min(9,by[z].length);if(c>n){n=c;bz=z}});
    [0,1,2].forEach(function(k){if(p[k])return;var f=function(t){return tier(t.brand)===k};p[k]=(by[bz]||[]).filter(f)[0]||a.filter(f)[0]||null});return p}
  function gload(){var it=X.item(),s=it.size||{},v=veh(),k=X.sku()+'|'+(v?pickedKey(v):'')+'|'+(G.want||'');if(G.k===k)return;var g=G={k:k,want:G.want,busy:1};gdraw();
    if(kindOf(s)==='utv'){g.busy=0;g.utv=1;gdraw();return}
    (v?data(v).then(function(f){return pickVersion(f,v.version)},function(){return null}):Promise.resolve(null)).then(function(f){if(f&&!sameBolt(bolts(s.boltPattern),(f.bolts&&f.bolts.length?f.bolts:[f.bolt]).reduce(function(a,b){return a.concat(bolts(b))},[]))){f=null;g.nofit=1}
      var c=sizesFor(s,f),lt=needsLT(s),err=0,best=null;g.list=c.slice(0,8);if(g.want)c=c.filter(function(x){return x.z===g.want});
      function one(x){return atd(x).then(function(a){var p=pick(a,lt);p.forEach(function(t){if(t)t.__z=x.z});return {c:x,p:p}},function(){err++;return null})}
      function take(r){r.forEach(function(x){if(x&&count(x.p)&&(!best||count(x.p)>count(best.p)))best=x})}
      function step(i){if(i>=c.length||i>=5||(best&&full(best.p)))return Promise.resolve();return Promise.all(c.slice(i,i?i+2:1).map(one)).then(function(r){take(r);return step(i?i+2:1)})}
      return step(0).then(function(){if(best&&full(best.p))return best.p;
        /* fill an empty tier from the wheel supplier (fits this rim, price by quote) */
        return wp(s).then(function(a){return wpPick(a,best?best.p:[null,null,null])},function(){err++;return best?best.p:[null,null,null]})}).then(function(p){g.c=best&&best.c;g.p=p;g.err=!count(p)&&err>0})
    }).catch(function(){g.err=1}).then(function(){if(G!==g)return;g.busy=0;var b=gbox;if(b&&b.querySelector('.etlw')&&window.ETLoad){try{ETLoad.done(b)}catch(_){}setTimeout(gdraw,400)}else gdraw()})}
  function stock(t){var s=t.stock||{},l=/^(In stock|Ready in|Ships in)/.test(s.label||'')?s.label:s.status==='low'?'Low stock':'In stock';return '<span class="etf-stock etf-stock--'+esc(s.status)+'">'+esc(T(l))+'</span>'}
  function card(t,k){var tag='<p class="egbb-t egbb-t--'+k+'"><b>'+esc(T(LAB[k][0]))+'</b><span>'+esc(T(LAB[k][1]))+'</span></p>',w=X.line();
    if(!t)return '<li class="egbb egbb--none">'+tag+'<div class="egbb-i"><b>'+esc(T('We will find one for you'))+'</b><p>'+esc(T('No tire in this group is listed for this wheel right now. Ask us and we will price one.'))+'</p></div>'+X.cta('quote',T('Quote this option'),'Wheel + tire package, '+LAB[k][0]+' tire option: '+w,'etf-btn--ghost')+'</li>';
    X.keep(t);var p=price(t),h=esc(X.href(t)),u=t.image||(t.images&&t.images[0])||'',sk=esc(String(t.sku).replace(/^TDW-/,'')),n=X.model(t);
    return '<li class="egbb">'+tag+'<a class="eti-rim" data-row="'+sk+'" href="'+h+'" tabindex="-1" aria-hidden="true">'+(u?'<img src="'+esc(u)+'" alt="" width="170" height="170" loading="lazy" decoding="async">':'')+'</a><div class="egbb-i"><span class="etf-brand">'+esc(X.brand(t))+'</span><b><a data-row="'+sk+'" href="'+h+'">'+esc(n)+'</a></b><span class="etf-spec">'+esc(t.__z||'')+(t.finish?' · '+esc(t.finish):'')+'</span>'+
      (p!=null?'<span class="etf-price">'+m2(p)+' <small>'+esc(T('each, installation included'))+'</small></span><span class="egbb-4"><b>'+m2(p*4)+'</b> '+esc(T('for all 4'))+'</span>':'<span class="etf-price egbb-call">'+esc(T('Call for price'))+'</span>')+stock(t)+'</div>'+
      X.cta('quote',T('Quote package'),'Wheel + tire package ('+LAB[k][0]+'): '+w+' + '+[X.brand(t),n,t.__z,'Part # '+String(t.sku).replace(/^TDW-/,'')].filter(Boolean).join(' '),'etf-btn--red')+'</li>'}
  function gdraw(){if(!gbox)return;var g=G,v=veh();
    if(!near){gbox.innerHTML=ph();return}
    if(!g.k){gload();return}
    if(g.busy){if(!gbox.querySelector('.etlw')){gbox.innerHTML=window.ETLoad?ETLoad.html(esc(T('Finding tires…')),'card'):'<p class="etf-msg">'+esc(T('Finding tires…'))+'</p>';if(window.ETLoad)try{ETLoad.start(gbox)}catch(_){}}return}
    if(g.utv){gbox.innerHTML='<p class="etf-msg">'+esc(T('This is a UTV wheel. Tell us your machine and we will match three tires to it.'))+'</p>'+X.cta('quote',T('Quote package'),'UTV wheel + tire package, Good, Better and Best options: '+X.line(),'etf-btn--red');return}
    if(g.err){gbox.innerHTML='<p class="etf-msg">'+esc(T('Tire prices did not load.'))+' <a href="tel:+19542814200">(954) 281-4200</a></p><button type="button" class="etf-btn etf-btn--ghost" data-gbb-retry>'+esc(T('Try again'))+'</button>';return}
    var why=!g.c?T(count(g.p)?'Common sizes for this wheel. Our team confirms the size for your vehicle.':''):g.nofit?T('A common size for this wheel.'):g.c.src==='factory'?T('Factory size for your')+' '+name(v)+'.':g.c.src==='height'?T('Close to the factory height of your')+' '+name(v)+'.':T(v?'A common size for this wheel. Our team confirms the size for your vehicle.':'A common size for this wheel. Add your vehicle above to see its size.');
    var sel=g.c&&g.list&&g.list.length>1?'<label class="egbb-s"><span>'+esc(T('Tire size'))+'</span><select data-gbb-size>'+g.list.map(function(x){return '<option value="'+x.z+'"'+(x.z===g.c.z?' selected':'')+'>'+x.z+'</option>'}).join('')+'</select></label>':'';
    gbox.innerHTML=(sel||why?'<div class="egbb-h">'+sel+'<p>'+esc(why)+'</p></div>':'')+'<ul class="egbb-l">'+[0,1,2].map(function(k){return card(g.p[k],k)}).join('')+'</ul>'}
  function ph(){return '<ul class="egbb-l" aria-hidden="true"><li class="eti-ph"></li><li class="eti-ph"></li><li class="eti-ph"></li></ul>'}
  document.addEventListener('change',function(e){var s=e.target;if(s.matches&&s.matches('[data-fit-version]')){var v=veh();if(v){v.version=s.value;refocus=true;save(v)}return}
    if(s.matches&&s.matches('[data-gbb-size]')){G={want:s.value};gload()}});
  function watch(){if(near||!gbox)return;if(!window.IntersectionObserver){near=1;gdraw();return}if(io)io.disconnect();io=new IntersectionObserver(function(x){if(x.some(function(y){return y.isIntersecting})){io.disconnect();near=1;gdraw()}},{rootMargin:'300px'});io.observe(gbox)}

  /* et-item.js calls this after every paint. x = what this page is about (see fitCtx there) */
  var last='';
  window.ETFit={rules:R,list:list,vehicle:veh,label:function(){return name(veh())},
    /* a card opened from a vehicle search on the finder: that vehicle becomes the saved one */
    adopt:function(){var f=clean(ls('et_vehicle'));if(f&&!same(f,ls(KEY)))ls(KEY,{year:f.year,make:f.make,model:f.model,at:Date.now()})},
    mount:function(x){X=x;var m=x.main;if(last!==x.sku()){last=x.sku();G={}}box=m.querySelector('[data-efit]');gbox=m.querySelector('[data-egbb]');var had=open&&document.activeElement&&document.activeElement.closest&&document.activeElement.closest('.efit');draw();if(had){var s=box&&box.querySelector('select');if(s)s.focus()}if(code)resume();gdraw();watch()}};
  try{document.dispatchEvent(new Event('et:fit'))}catch(_){}
})();
