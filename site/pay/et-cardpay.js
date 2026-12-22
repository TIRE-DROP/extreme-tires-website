/* et-cardpay.js: pay by card ON extremetires.com/pages/checkout (Dec 15 2026, Justin: "ya build it").
   The card is typed into Clover's own secure iframes (checkout.clover.com), so no card number ever touches this site.
   Clover turns it into a one-time token; our server (Supabase function clover-card) charges it, runs 3-D Secure with Clover's
   3DS SDK, and marks the order paid exactly like the old hosted page did. et-cart.js calls ETCPAY.start(order, root) after an order
   is made; when this returns false (switch off, Clover not reachable, anything odd) the shopper goes to the hosted Clover page as before.
   Switch: settings.web_checkout.card_form (off | test | on). In "test" only a checkout opened with ?card=1 uses this form. */
(function(){
  if(window.ETCPAY)return;
  var API='https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/clover-card',PHONE='(954) 281-4200',TEL='+19542814200';
  function ls(k){try{return window.sessionStorage.getItem(k)}catch(_){return null}}
  function lsSet(k,v){try{window.sessionStorage.setItem(k,v)}catch(_){}}
  if(/[?&]card=1\b/.test(location.search))lsSet('et_card_test','1');
  if(/[?&]card=0\b/.test(location.search))lsSet('et_card_test','');
  var es=(function(){var l='';try{l=localStorage.getItem('et_cart_lang')||localStorage.getItem('et_lang')||''}catch(_){}l=l||document.documentElement.lang||navigator.language||'en';return /^"?es/i.test(l)})();
  var ES={'Secure payment':'Pago seguro','Back to cart':'Volver al carrito','Order':'Pedido','Card details':'Datos de la tarjeta','Name on card':'Nombre en la tarjeta','Card number':'Número de tarjeta',
    'Expiration':'Vencimiento','Security code':'Código de seguridad','Billing ZIP code':'Código postal de facturación','Pay':'Pagar','Processing…':'Procesando…','Paying with':'Pagando con','Checking with your bank…':'Verificando con tu banco…',
    'Encrypted and processed by Clover':'Cifrado y procesado por Clover','Your card details go straight to Clover, our payment processor. Extreme Tires never sees or stores your card number.':'Los datos de tu tarjeta van directo a Clover, nuestro procesador de pagos. Extreme Tires nunca ve ni guarda el número de tu tarjeta.',
    'Your bank may ask you to confirm it is you. That is normal and keeps your card safe.':'Tu banco puede pedirte confirmar que eres tú. Es normal y protege tu tarjeta.',
    'Having trouble? Pay on the Clover secure page instead':'¿Problemas? Paga en la página segura de Clover','Order summary':'Resumen del pedido','Items':'Artículos','Installation':'Instalación','Included':'Incluida',
    'Mobile service fee':'Cargo de servicio móvil','Sales tax':'Impuesto de venta','Florida New Tire Fee':'Cargo de Florida por llanta nueva','Total':'Total','each':'c/u','Qty':'Cant.','Low stock':'Pocas unidades','Express checkout':'Pago rápido','or pay with card':'o paga con tarjeta','Pay with':'Pagar con','Pay with Apple Pay':'Pagar con Apple Pay','In stock':'Disponible','We confirm availability':'Confirmamos disponibilidad',
    'Install at our Sunrise shop':'Instalación en nuestro taller en Sunrise','Mobile install: we come to you':'Instalación móvil: vamos a ti','Requested time':'Horario solicitado','Morning':'Mañana','Midday':'Mediodía','Afternoon':'Tarde',
    'Our team confirms fitment before we install.':'Nuestro equipo confirma la medida antes de instalar.',
    'Please check the card details.':'Revisa los datos de la tarjeta.','Your card was declined. Nothing was charged. Try another card or call us.':'Tu tarjeta fue rechazada. No se cobró nada. Prueba otra tarjeta o llámanos.',
    'The security code (CVV) did not match, so the payment was cancelled. Check it and try again.':'El código de seguridad (CVV) no coincidió y el pago se canceló. Revísalo e intenta de nuevo.',
    'The billing ZIP code did not match your card, so the payment was cancelled. Check it and try again.':'El código postal no coincidió con tu tarjeta y el pago se canceló. Revísalo e intenta de nuevo.',
    'Your bank could not verify this card. Nothing was charged. Try again or use another card.':'Tu banco no pudo verificar esta tarjeta. No se cobró nada. Intenta de nuevo o usa otra tarjeta.',
    'For your security, payments for this order are paused. Please call us to finish.':'Por tu seguridad, los pagos de este pedido están en pausa. Llámanos para terminar.',
    'This order can no longer be paid online. Please call us.':'Este pedido ya no se puede pagar en línea. Llámanos.',
    'Something went wrong. Nothing was charged. Please try again.':'Algo salió mal. No se cobró nada. Intenta de nuevo.','Confirming your payment. Please keep this page open…':'Confirmando tu pago. No cierres esta página…',
    'We are still confirming this payment with your bank. Please do not pay again. Call us and we will check it for you.':'Todavía estamos confirmando este pago con tu banco. Por favor no pagues otra vez. Llámanos y lo revisamos.','Call':'Llamar','Payment received! Taking you to your order…':'¡Pago recibido! Te llevamos a tu pedido…'};
  function t(s){return es&&ES[s]||s}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function lname(l){var b=String(l.brand||'').trim(),n=String(l.name||'').trim();if(b&&n.toLowerCase().indexOf(b.toLowerCase())===0)return n;return [b,n].filter(Boolean).join(' ')}
  function stk(v){if(v==null||v==='')return '';var s=String(v).toLowerCase(),lbl,c='';if(s==='low'){lbl=t('Low stock');c=' etp-low'}else if(s==='out'||s==='call'||s==='0'){lbl=t('We confirm availability');c=' etp-call'}else lbl=t('In stock');return '<span class="etp-stock'+c+'">'+lbl+'</span>'}
  function usd(c){return '$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
  function post(act,body){return fetch(API+'?act='+act,{method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(body)})
    .then(function(r){return r.json()}).then(function(j){return j&&typeof j.ok==='boolean'?j:{ok:false,reason:'busy',lost:true}}).catch(function(){return{ok:false,reason:'busy',lost:true}})}
  var loaded={};
  function load(src){if(loaded[src])return loaded[src];loaded[src]=new Promise(function(ok,no){var s=document.createElement('script');s.src=src;s.async=true;s.onload=ok;s.onerror=function(){delete loaded[src];no(new Error('load'))};document.head.appendChild(s)});return loaded[src]}
  function cart(){try{var a=JSON.parse(localStorage.getItem('et_cart_v1')||'[]');return Array.isArray(a)?a:[]}catch(_){return[]}}
  var CSS='.etp-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.etp-back{background:none;border:0;padding:6px 0;font:600 15px/1.2 Inter,Arial,sans-serif;color:#16171a;text-decoration:underline;cursor:pointer}'+
    '.etp-lock{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#1d6b35;font-weight:700;background:#eaf6ee;border-radius:999px;padding:6px 12px}'+
    '.etp-f{height:52px;border:1px solid #8a9099;border-radius:10px;background:#fff;overflow:hidden;transition:border-color .15s,box-shadow .15s}.etp-f iframe{width:100%!important;height:100%!important;border:0}'+
    '.etp-f.is-bad{border-color:#e3161b;box-shadow:0 0 0 2px rgba(227,22,27,.18)}.etp-err{display:block;min-height:18px;font-size:13px;color:#b80f13;margin-top:4px}'+
    '.etp-brands{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 6px}.etp-brands span{font:800 11px/1 Montserrat,Arial,sans-serif;letter-spacing:.04em;border:1px solid #d9dce1;border-radius:6px;padding:6px 8px;color:#16171a;background:#f7f8fa}.etp-brands span{transition:opacity .2s,background .2s,color .2s}.etp-brands.has-on span{opacity:.35}.etp-brands.has-on span.on{opacity:1;background:#16171a;color:#fff;border-color:#16171a}.etp-chip{display:inline-block;font:800 12px/1 Montserrat,Arial,sans-serif;letter-spacing:.04em;background:#16171a;color:#fff;border-radius:6px;padding:6px 8px;vertical-align:middle}'+
    '#etp-pay{width:100%;margin-top:16px;min-height:56px;font-size:16px}.etp-hosted{display:inline-block;margin-top:12px;font-size:14px;color:#4a515b!important;text-decoration:underline}'+
    '.etp-items{list-style:none;margin:0 0 10px;padding:0}.etp-items li{display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid #eceef1}.etp-items li:last-child{border-bottom:0}'+
    '.etp-items img,.etp-items .etc-ph{width:84px;height:84px;object-fit:contain;border-radius:10px;background:#f3f4f6;flex:none}.etp-it{flex:1;min-width:0}.etp-it b{display:block;line-height:1.25}.etp-it span{display:block;color:#4a515b;font-size:14px}'+
    '.etp-it .etp-stock{color:#1d6b35;font-weight:600;font-size:13px}.etp-it .etp-low{color:#a15c00}.etp-it .etp-call{color:#555}.etp-amt{font-weight:700;white-space:nowrap}.etp-inst{background:#f7f8fa;border-radius:10px;padding:10px 12px;font-size:14px;color:#16171a;margin:6px 0 10px}'+
    '.etp-busy{position:fixed;inset:0;background:rgba(13,13,14,.55);display:flex;align-items:center;justify-content:center;z-index:9998}.etp-busy div{background:#fff;border-radius:14px;padding:22px 26px;font:700 16px/1.4 Inter,Arial,sans-serif;color:#16171a;box-shadow:0 10px 40px rgba(0,0,0,.3);max-width:320px;text-align:center}'+
    '.etp-ok{background:#eaf6ee;border:1px solid #1d6b35;color:#124422;border-radius:10px;padding:12px 14px;font-weight:700;margin:0 0 14px}'+
    '.etp-wal{margin:0 0 18px}.etp-wal h2{margin-bottom:10px}#etp-gpay{min-height:48px}#etp-apay{min-height:48px;margin-top:10px}#etp-gpay iframe,#etp-apay iframe{width:100%!important;height:52px!important;border:0}'+
    '.etp-apl{display:flex;align-items:center;justify-content:center;gap:6px;height:52px;border-radius:10px;background:#000;color:#fff!important;text-decoration:none!important;font:600 18px -apple-system,BlinkMacSystemFont,sans-serif}.etp-apl b{font-weight:600}'+
    '.etp-or{display:flex;align-items:center;gap:10px;color:#6b7280;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin:16px 0 0}.etp-or:before,.etp-or:after{content:"";flex:1;height:1px;background:#d9dce1}'+
    '#threedsContainer{z-index:10000!important}';

  function start(order,root){
    var token=((order.pay_url||'').match(/[?&]t=([A-Za-z0-9_-]{16,40})/)||[])[1];
    if(!token||!root)return Promise.resolve(false);
    var test=ls('et_card_test')==='1';
    /* a payment for this order is still being confirmed (page reloaded meanwhile): ask again for a little while before giving up */
    function init1(n){return post('card_init',{t:token,test:test}).then(function(i){return i&&i.checking&&n>0?new Promise(function(ok){setTimeout(ok,6000)}).then(function(){return init1(n-1)}):i})}
    return init1(6).then(function(init){
      if(!init||!init.ok||!init.public_key)return false;
      var prod=init.env!=='sandbox',SDK=prod?'https://checkout.clover.com/sdk.js':'https://checkout.sandbox.dev.clover.com/sdk.js',
        TDS=prod?'https://checkout.clover.com/clover3DS/clover3DS-sdk.js':'https://checkout.sandbox.dev.clover.com/clover3DS/clover3DS-sdk.js';
      return Promise.all([load(SDK),load(TDS)]).then(function(){
        if(typeof window.Clover!=='function'||typeof window.Clover3DS!=='function')return false;
        try{if(!window._3DSUtil){try{window._3DSUtil=new window.Clover3DS({merchantUuid:init.merchant_id})}catch(_){window._3DSUtil=new window.Clover3DS(init.merchant_id)}}}catch(e){return false}
        if(!window._3DSUtil||typeof window._3DSUtil.getBrowserInfo!=='function')return false;
        return render(root,init,token,order);
      }).catch(function(){return false});
    });
  }

  function render(root,init,token,order){
    var o=init.order||{lines:[],total_cents:init.amount_cents},items=cart(),total=init.amount_cents;
    function photo(l){var x=items.filter(function(c){return String(c.s)===String(l.sku)})[0];return x&&x.i?x.i:''}
    var NM={morning:'Morning',midday:'Midday',afternoon:'Afternoon'};
    var when='';if(o.pref_date){var p=String(o.pref_date).split('-'),dt=new Date(+p[0],p[1]-1,+p[2]);try{when=dt.toLocaleDateString(es?'es-US':'en-US',{weekday:'long',month:'short',day:'numeric'})}catch(_){when=o.pref_date}if(o.pref_window)when+=' · '+t(NM[o.pref_window]||o.pref_window)}
    function row(a,b,c){return '<div class="etc-tr'+(c?' '+c:'')+'"><span>'+a+'</span><b>'+b+'</b></div>'}
    var tireN=(o.lines||[]).filter(function(l){return l.type==='tire'}).reduce(function(n,l){return n+l.qty},0),fee=Math.min(o.tax_cents||0,tireN*100);
    var summary='<ul class="etp-items">'+(o.lines||[]).map(function(l){var im=photo(l);
        return '<li>'+(im?'<img src="'+esc(im)+'" alt="'+esc([l.brand,l.name].join(' '))+'" width="84" height="84" loading="lazy">':'<span class="etc-ph" aria-hidden="true"></span>')+
          '<div class="etp-it"><b>'+esc(lname(l))+'</b><span>'+esc(l.size||'')+'</span><span>'+t('Qty')+' '+l.qty+' × '+usd(l.unit_cents)+' '+t('each')+'</span>'+stk(l.stock)+'</div>'+
          '<div class="etp-amt">'+usd(l.total_cents)+'</div></li>'}).join('')+'</ul>'+
      '<div class="etp-inst">'+(o.install==='mobile'?t('Mobile install: we come to you'):t('Install at our Sunrise shop'))+(when?'<br>'+t('Requested time')+': '+esc(when):'')+'</div>'+
      (o.subtotal_cents!=null?row(t('Items'),usd(o.subtotal_cents))+(tireN||o.install_cents?row(t('Installation'),o.install_cents?usd(o.install_cents):t('Included')):'')+(o.mobile_fee_cents?row(t('Mobile service fee'),usd(o.mobile_fee_cents)):'')+
        row(t('Sales tax'),usd((o.tax_cents||0)-fee))+(fee?row(t('Florida New Tire Fee'),usd(fee)):''):'')+row(t('Total'),usd(total),'etc-total')+
      '<p class="etc-fine">'+t('Our team confirms fitment before we install.')+'</p>';
    if(!document.getElementById('etp-css')){var st=document.createElement('style');st.id='etp-css';st.textContent=CSS;document.head.appendChild(st)}
    root.innerHTML='<div class="etp-top"><button type="button" class="etp-back" id="etp-back">← '+t('Back to cart')+'</button><span class="etp-lock">🔒 '+t('Encrypted and processed by Clover')+'</span></div>'+
      '<h1>'+t('Secure payment')+'</h1><p class="etc-fine">'+t('Order')+' #'+esc(o.order_no||(order.order_no||''))+' · '+usd(total)+'</p>'+
      '<div class="etc-grid"><div><form class="etc-box" id="etp-form" novalidate>'+
        '<div class="etp-wal" id="etp-wal" hidden><h2>'+t('Express checkout')+'</h2><div id="etp-gpay"></div><div id="etp-apay" hidden></div><div class="etp-or">'+t('or pay with card')+'</div></div>'+
        '<h2>'+t('Card details')+'</h2>'+
        '<div class="etp-brands" id="etp-brands" aria-hidden="true"><span data-b="VISA">VISA</span><span data-b="MC">MASTERCARD</span><span data-b="AMEX">AMEX</span><span data-b="DISCOVER">DISCOVER</span></div>'+
        '<p class="etc-msg" id="etp-msg" role="alert" tabindex="-1" hidden></p>'+
        '<label for="etp-name">'+t('Name on card')+'</label><div class="etp-f" id="etp-name"></div><span class="etp-err" data-e="CARD_NAME"></span>'+
        '<label for="etp-num">'+t('Card number')+'</label><div class="etp-f" id="etp-num"></div><span class="etp-err" data-e="CARD_NUMBER"></span>'+
        '<div class="etc-two"><div><label>'+t('Expiration')+'</label><div class="etp-f" id="etp-date"></div><span class="etp-err" data-e="CARD_DATE"></span></div>'+
        '<div><label>'+t('Security code')+'</label><div class="etp-f" id="etp-cvv"></div><span class="etp-err" data-e="CARD_CVV"></span></div></div>'+
        '<label>'+t('Billing ZIP code')+'</label><div class="etp-f" id="etp-zip"></div><span class="etp-err" data-e="CARD_POSTAL_CODE"></span>'+
        '<button type="submit" class="etc-btn" id="etp-pay">'+t('Pay')+' '+usd(total)+'</button>'+
        '<p class="etc-fine">'+t('Your card details go straight to Clover, our payment processor. Extreme Tires never sees or stores your card number.')+' '+t('Your bank may ask you to confirm it is you. That is normal and keeps your card safe.')+'</p>'+
        '<a class="etp-hosted" id="etp-hosted" href="'+esc(order.pay_url)+'">'+t('Having trouble? Pay on the Clover secure page instead')+'</a>'+
      '</form></div><aside class="etc-sticky"><div class="etc-box"><h2>'+t('Order summary')+'</h2>'+summary+'</div></aside></div>';
    try{window.scrollTo({top:Math.max(0,root.getBoundingClientRect().top+window.pageYOffset-20),behavior:'smooth'})}catch(_){}

    var clover;try{clover=new window.Clover(init.public_key,{merchantId:init.merchant_id})}catch(e){return false}
    var els=clover.elements(),SY={body:{fontFamily:'Inter, "Helvetica Neue", Arial, sans-serif',fontSize:'17px'},input:{fontSize:'17px',color:'#16171a',padding:'0 14px',height:'50px'}};
    var MAP={CARD_NAME:'#etp-name',CARD_NUMBER:'#etp-num',CARD_DATE:'#etp-date',CARD_CVV:'#etp-cvv',CARD_POSTAL_CODE:'#etp-zip'},state={};
    try{Object.keys(MAP).forEach(function(k){var el=els.create(k,SY);el.mount(MAP[k]);['change','blur'].forEach(function(ev){el.addEventListener(ev,function(e){mark(e)})})})}catch(e){return false}
    function mark(e){Object.keys(e||{}).forEach(function(k){var v=e[k]||{};state[k]=v;var box=root.querySelector(MAP[k]),er=root.querySelector('[data-e="'+k+'"]');if(!box||!er)return;
      var bad=!!(v.error&&v.touched);box.classList.toggle('is-bad',bad);er.textContent=bad?String(v.error):''})}
    var form=root.querySelector('#etp-form'),btn=root.querySelector('#etp-pay'),msg=root.querySelector('#etp-msg'),busyEl=null,session=init.session,charge='',waiting=false,timer=null;
    function say(m,ok){if(!m){msg.hidden=true;return}msg.hidden=false;msg.className=ok?'etp-ok':'etc-msg';msg.innerHTML=esc(t(m))+(ok?'':' <a href="tel:'+TEL+'">'+t('Call')+' '+PHONE+'</a>');try{msg.focus()}catch(_){}}
    function busy(text){if(!text){if(busyEl){busyEl.remove();busyEl=null}btn.disabled=false;btn.textContent=t('Pay')+' '+usd(total);return}
      btn.disabled=true;btn.textContent=t('Processing…');if(!busyEl){busyEl=document.createElement('div');busyEl.className='etp-busy';busyEl.setAttribute('role','status');busyEl.innerHTML='<div></div>';document.body.appendChild(busyEl)}busyEl.firstChild.textContent=t(text)}
    var REASON={declined:'Your card was declined. Nothing was charged. Try another card or call us.',cvv:'The security code (CVV) did not match, so the payment was cancelled. Check it and try again.',
      zip:'The billing ZIP code did not match your card, so the payment was cancelled. Check it and try again.','3ds':'Your bank could not verify this card. Nothing was charged. Try again or use another card.',
      locked:'For your security, payments for this order are paused. Please call us to finish.',link_rate:'For your security, payments for this order are paused. Please call us to finish.',ip_rate:'For your security, payments for this order are paused. Please call us to finish.',blocked:'For your security, payments for this order are paused. Please call us to finish.',
      expired:'This order can no longer be paid online. Please call us.',cancelled:'This order can no longer be paid online. Please call us.',not_found:'This order can no longer be paid online. Please call us.'};
    function done(){busy('Payment received! Taking you to your order…');try{localStorage.removeItem('et_cart_v1')}catch(_){}
      setTimeout(function(){location.href=(location.hostname==='pay.extremetires.com'?'https://extremetires.com':'')+'/pages/order-received?order='+encodeURIComponent(o.order_no||order.order_no||'')},900)}
    /* Dec 22 2026 (Justin: "fix the card charge"): when the answer to a charge is not known (dropped signal, or the server says checking) never say
       "nothing was charged": ask the server what happened, and if it still can't tell after 3 minutes, close the form and say do not pay again. */
    function follow(lost){waiting=false;clearTimeout(timer);busy('Confirming your payment. Please keep this page open…');var t0=Date.now();
      (function ask(){setTimeout(function(){post('card_status',{t:token,session:session}).then(function(j){
        if(j.ok&&j.paid)return done();
        var age=Date.now()-t0;
        if(j.checking||j.lost||(lost&&age<12000)){if(age<180000)return ask();return shut()}   /* the charge may still be on its way to the server */
        if(j.reason==='session')return shut();
        handle(j)})},4000)})()}
    function shut(){busy('');say('We are still confirming this payment with your bank. Please do not pay again. Call us and we will check it for you.');
      btn.disabled=true;btn.style.display='none';['#etp-hosted','#etp-wal'].forEach(function(q){var x=root.querySelector(q);if(x)x.style.display='none'})}
    function handle(j){
      if(j&&(j.checking||j.lost))return follow(j.lost);
      if(j&&j.ok&&j.paid)return done();
      if(j&&j.reason==='paid')return done();
      if(j&&j.ok&&j.next&&j.charge)return threeDS(j);
      waiting=false;clearTimeout(timer);busy('');say(REASON[j&&j.reason]||'Something went wrong. Nothing was charged. Please try again.');
      if(j&&/^(locked|link_rate|ip_rate|blocked|expired|cancelled|not_found)$/.test(j.reason)){btn.disabled=true;btn.style.display='none'}
    }
    function finalize(flow){if(!waiting)return;waiting=false;clearTimeout(timer);busy('Checking with your bank…');
      post('card_finalize',{t:token,session:session,charge:charge,flow_status:flow}).then(handle)}
    document.addEventListener('executePatch',function(e){var d=e&&e.detail||{},f=d._3DSStatus||d['3DSStatus']||d.status||'';if(f)finalize(String(f))});
    function threeDS(j){
      charge=j.charge;waiting=true;var d=j.data||{},u=window._3DSUtil;busy('Checking with your bank…');
      try{
        if(j.next==='method'){u.perform3DSFingerPrinting({threeDSServerTransID:d.threeds_server_transaction_id,threeDSMethodUrl:d.method_url,methodNotificationUrl:d.method_notification_url});
          clearTimeout(timer);timer=setTimeout(function(){finalize('THREEDS_METHOD_FLOW_COMPLETED')},15000)}
        else{if(busyEl){busyEl.remove();busyEl=null}/* the bank's challenge screen takes over the page */
          u.perform3DSChallenge({messageVersion:d.threeds_protocol_version,acsTransID:d.acs_transaction_id,acsUrl:d.acs_url,threeDSServerTransID:d.threeds_server_transaction_id});
          clearTimeout(timer);timer=setTimeout(function(){finalize('CHALLENGE_FLOW_FAILED')},11*60000)}
      }catch(e){waiting=false;busy('');say('Something went wrong. Nothing was charged. Please try again.')}
    }
    /* Dec 20 2026 (Justin): Clover never tells the page the brand while typing (card data stays in its iframe), but createToken hands back
       card.brand + last4 when Pay is pressed: light that badge and show "Paying with VISA •••• 4242" while it processes. */
    function showCard(c){try{c=c||{};var raw=String(c.brand||c.cardType||'').toUpperCase().replace(/[^A-Z]/g,''),l4=String(c.last4||'').replace(/\D/g,'').slice(-4);
      var b=/^VISA/.test(raw)?'VISA':/^(MC|MASTER)/.test(raw)?'MC':/^(AMEX|AMERICAN)/.test(raw)?'AMEX':/^DISC/.test(raw)?'DISCOVER':'';
      var box=root.querySelector('#etp-brands');if(box&&b){box.classList.add('has-on');[].forEach.call(box.children,function(x){x.classList.toggle('on',x.getAttribute('data-b')===b)})}
      var name={VISA:'VISA',MC:'MASTERCARD',AMEX:'AMEX',DISCOVER:'DISCOVER'}[b]||'';if(!(name||l4))return;busy('Processing…');if(busyEl)busyEl.firstChild.innerHTML=esc(t('Paying with'))+' '+(name?'<span class="etp-chip">'+name+'</span> ':'')+(l4?'•••• '+esc(l4):'')+'…'}catch(_){}}
    form.addEventListener('submit',function(e){e.preventDefault();if(btn.disabled)return;say('');busy('Processing…');
      clover.createToken().then(function(r){
        if(!r||!r.token){busy('');var errs=(r&&r.errors)||{};Object.keys(errs).forEach(function(k){var v=errs[k],er=root.querySelector('[data-e="'+k+'"]'),box=root.querySelector(MAP[k]);if(er)er.textContent=typeof v==='string'?v:(v&&v.error)||'';if(box)box.classList.add('is-bad')});return say('Please check the card details.')}
        showCard(r.card);var bi={};try{bi=window._3DSUtil.getBrowserInfo()||{}}catch(_){}
        return post('card_charge',{t:token,session:session,token:r.token,browser_info:bi}).then(handle);
      }).catch(function(){busy('');say('Something went wrong. Nothing was charged. Please try again.')});
    });
    /* Express checkout: Google Pay (Clover PAYMENT_REQUEST_BUTTON) and Apple Pay (needs Clover domain verification, so only when the server says init.apple_pay) */
    function findTok(x,d){if(!x||d>5)return '';if(typeof x==='string')return /^clv_[A-Za-z0-9_-]{8,}$/.test(x)?x:'';if(typeof x!=='object')return '';
      for(var k in x){try{var v=findTok(x[k],d+1);if(v)return v}catch(_){}}return ''}
    function walletPay(detail,after){var tok=findTok(detail,0);
      if(!tok){if(after)after('failed');return say('Something went wrong. Nothing was charged. Please try again.')}
      say('');busy('Processing…');var bi={};try{bi=window._3DSUtil.getBrowserInfo()||{}}catch(_){}
      post('card_charge',{t:token,session:session,token:tok,browser_info:bi,wallet:true}).then(function(j){
        if(after)after(j&&(j.paid||j.reason==='paid'||j.next)?'success':'failed');handle(j)})}
    var wal=root.querySelector('#etp-wal'),anyW=false;
    function noG(){var g=root.querySelector('#etp-gpay');if(g)g.remove()}
    function addG(){try{
      var gp=els.create('PAYMENT_REQUEST_BUTTON',{paymentReqData:{total:{label:'Extreme Tires',amount:total},options:{button:{buttonType:'short'}}}});
      gp.mount('#etp-gpay');gp.addEventListener('paymentMethod',function(ev){walletPay(ev&&(ev.detail||ev))});wal.hidden=false}catch(e){noG()}}
    /* only show Google Pay when this browser can actually use it (Google's own readiness check) */
    if(init.google_pay!==false){load('https://pay.google.com/gp/p/js/pay.js').then(function(){
        var G=window.google&&google.payments&&google.payments.api;if(!G)return noG();
        return new G.PaymentsClient({environment:'PRODUCTION'}).isReadyToPay({apiVersion:2,apiVersionMinor:0,allowedPaymentMethods:[{type:'CARD',parameters:{allowedAuthMethods:['PAN_ONLY','CRYPTOGRAM_3DS'],allowedCardNetworks:['AMEX','DISCOVER','MASTERCARD','VISA']}}]})
          .then(function(r){if(r&&r.result)addG();else noG()});
      }).catch(noG)}
    else noG();
    if(init.apple_pay===true&&window.ApplePaySession){try{
      var areq=clover.createApplePaymentRequest({amount:total,countryCode:'US',currencyCode:'USD'});
      var ap=els.create('PAYMENT_REQUEST_BUTTON_APPLE_PAY',{applePaymentRequest:areq,sessionIdentifier:init.merchant_id});
      var apEl=root.querySelector('#etp-apay');apEl.hidden=false;ap.mount('#etp-apay');anyW=true;
      window.addEventListener('paymentMethod',function(ev){var d=ev&&ev.detail||{};if(!d.tokenRecieved&&!d.token)return;
        walletPay(d,function(st){try{clover.updateApplePaymentStatus(st)}catch(_){}})});
    }catch(e){}}
    /* Apple Pay can't run on extremetires.com (Shopify owns its Apple domain file), so Safari gets a button that opens the
       same order on pay.extremetires.com, where Apple Pay is verified. Server sends apple_pay_url only when switched on. */
    if(init.apple_pay!==true&&init.apple_pay_url&&window.ApplePaySession){try{
      var apa=document.createElement('a');apa.className='etp-apl';apa.href=init.apple_pay_url+(ls('et_card_test')==='1'?'&card=1':'');
      apa.setAttribute('aria-label',t('Pay with Apple Pay'));apa.innerHTML='<span>'+t('Pay with')+'</span> <b>\uF8FF Pay</b>';
      var apEl2=root.querySelector('#etp-apay');apEl2.hidden=false;apEl2.appendChild(apa);anyW=true}catch(e){}}
    if(anyW)wal.hidden=false;
    root.querySelector('#etp-back').addEventListener('click',function(){if(window.ETCPAY_BACK)location.href=window.ETCPAY_BACK;else location.reload()});
    return true;
  }
  window.ETCPAY={start:start};
})();
