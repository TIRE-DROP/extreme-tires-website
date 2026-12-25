/* et-chat.js  Extreme Tires wheel fitment chat (Dec 13 2026)
   Embed on extremetires.com (one line, before </body>):
     <script src="https://extreme-tires-website.vercel.app/chat/et-chat.js" defer></script>
   It asks /api/chat/ first. The bubble shows ONLY when the chat is switched on (Vercel env CHAT_ENABLED=1) or the page was opened
   with ?etchat=<preview key> (kept for the tab in sessionStorage). Off = nothing is drawn, no other calls are made.
   Data: the year / make / model pick lists come from /api/wheelpros/vehicle/ (same as the wheel finder). Answers, wheel cards and
   prices come from /api/chat/ (Wheel Pros fitment + Wheel-Size factory sizes; never made up). The quote form posts to the same
   booking-intake door as the website's quote form (kind "quote"), so the lead shows up in the ops app like any other website quote. */
(function () {
  "use strict";
  if (window.__etChat) return; window.__etChat = true;
  var me = document.currentScript, base = (me && me.src ? me.src.replace(/\/chat\/et-chat\.js.*$/, "") : "https://extreme-tires-website.vercel.app");
  var API = base + "/api/chat/", VEH = base + "/api/wheelpros/vehicle/";
  var INTAKE = "https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/booking-intake", SRC = "https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/lead-source";
  var PHONE = "(954) 281-4200", TEL = "tel:+19542814200", BOOK = "https://extremetires.com/#schedule";
  var KEY = "";
  try { var q = new URLSearchParams(location.search).get("etchat"); if (q) sessionStorage.setItem("et_chat_key", q); KEY = sessionStorage.getItem("et_chat_key") || ""; } catch (e) {}
  if (me && me.getAttribute("data-key")) KEY = me.getAttribute("data-key");
  /* Dec 17 2026 (Justin): the staff app's "Chatbot" tab shows this same assistant full screen in a frame (/chat/staff/, data-staff="1").
     No customer sign-in there: the staff app hands its own staff sign-in to the frame (postMessage), and the server checks it is a
     real staff login (my_profile) before it answers. Quote / booking forms still go to the team, marked STAFF CHAT. */
  var STAFF = !!(me && me.getAttribute("data-staff")), STAFF_TOK = "", tokWait = [];
  var STAFF_ORIGINS = /^https:\/\/extreme-tires-staff(-[a-z0-9-]+)?\.vercel\.app$/i;
  if (STAFF) {
    window.addEventListener("message", function (e) {
      if (!e || !STAFF_ORIGINS.test(String(e.origin)) || !e.data || e.data.type !== "et-staff-token") return;
      STAFF_TOK = typeof e.data.token === "string" ? e.data.token : "";
      if (e.data.lang === "es" || e.data.lang === "en") { try { if (!sessionStorage.getItem("et_chat_lang")) { document.documentElement.lang = e.data.lang; lang = e.data.lang; } } catch (x) {} }
      var w = tokWait; tokWait = []; w.forEach(function (f) { f(); });
    });
    try { if (window.parent && window.parent !== window) window.parent.postMessage({ type: "et-chat-ready" }, "*"); } catch (e) {}
  }
  /* a fresh staff token right before each question (the staff app refreshes it every hour); 1.5 s at most */
  function staffTok() {
    if (!STAFF) return Promise.resolve("");
    return new Promise(function (res) {
      var done = false, fin = function () { if (!done) { done = true; res(STAFF_TOK); } };
      tokWait.push(fin); setTimeout(fin, 1500);
      try { window.parent.postMessage({ type: "et-chat-need-token" }, "*"); } catch (e) { fin(); }
    });
  }

  var T = {
    en: { open: "Ask a tech", dock: "Ask a tech", title: "Extreme Tires Assistant", sub: "Wheels, tires, lifts & repairs", year: "Year", make: "Make", model: "Model",
      hello: "Hi! Ask me anything about wheels, tires or lift kits. Car trouble? Our techs will check it, just call or book. Pick your vehicle above and I can show you wheels that fit, with prices.",
      ph: "Ask about wheels, tires, lifts, repairs…", send: "Send", chips: ["What wheels fit my car?", "Leveling kit vs lift kit?", "What tire size do I need?", "Talk to a person", "Book a visit"],
      quote: "Get a quote", call: "Call " + PHONE, book: "Book a visit", wheels: "See all wheels", each: "each", stock: { in_stock: "In stock", low: "Low stock", call: "Call for stock" },
      think: "Checking our catalog…", err: "Sorry, I couldn't reach the shop's catalog. Call us at " + PHONE + ".",
      qTitle: "Get a quote", qFor: "For", name: "First and last name", phone: "Best phone number", email: "E-mail (optional)", note: "Anything else? (tires, lift, timing…)",
      ok: "It is OK to call or e-mail me about this request.", qSend: "Send my quote request", qDone: "Got it! Our team will reach out shortly. Need it now? Call " + PHONE + ".",
      eName: "Please enter your name.", ePhone: "Please enter a 10-digit phone number.", eOk: "Please tick the box so we may contact you about this request.",
      bTitle: "Book a visit", bWhere: "Where?", bShop: "At the Sunrise shop", bMobile: "At my location", bSvc: "Service", bDate: "Day", bWin: "Time",
      wins: { morning: "Morning", midday: "Midday", afternoon: "Afternoon", evening: "Evening", any: "Any time" }, bVeh: "Vehicle", vYear: "Year", vMake: "Make", vModel: "Model",
      addr: "Street address", zip: "ZIP", bNote: "Tire size, what's wrong, anything else", bSms: "Text me about this visit", bSend: "Send booking request",
      bDone: "Request sent! Our team will call or text to confirm the exact time. Need it sooner? Call " + PHONE + ".", bShopOnly: "This service is done at our shop.",
      eSvc: "Please pick a service.", eDate: "Please pick a day.", eVeh: "Please enter the vehicle make and model.", eAddr: "Please enter the street address and 5-digit ZIP.",
      fine: "Prices are per wheel. Tires, mounting, balancing and tax not included. Our team confirms fitment before install.", close: "Close chat",
      gEye: "Members only", gTitle: "Sign in to chat with a tech", gText: "The Extreme Tires Assistant is free for account members. Create your free account with your cell number, or log in, and start asking.",
      gUp: "Sign up free", gIn: "Log in", gCall: "Or call us at " + PHONE },
    es: { open: "Pregunte a un técnico", dock: "Chat técnico", title: "Asistente Extreme Tires", sub: "Rines, gomas, lifts y reparaciones", year: "Año", make: "Marca", model: "Modelo",
      hello: "¡Hola! Pregúnteme lo que quiera sobre rines, gomas o lift kits. ¿Problemas con el carro? Nuestros técnicos se lo revisan, solo llame o reserve. Elija su vehículo arriba y le muestro los rines que le sirven, con precios.",
      ph: "Pregunte sobre rines, gomas, lifts, reparaciones…", send: "Enviar", chips: ["¿Qué rines le sirven a mi carro?", "¿Leveling kit o lift kit?", "¿Qué medida de goma necesito?", "Hablar con una persona", "Reservar cita"],
      quote: "Pedir cotización", call: "Llamar " + PHONE, book: "Reservar cita", wheels: "Ver todos los rines", each: "c/u", stock: { in_stock: "En inventario", low: "Pocas unidades", call: "Llame para inventario" },
      think: "Buscando en nuestro catálogo…", err: "Disculpe, no pude conectar con el catálogo. Llámenos al " + PHONE + ".",
      qTitle: "Pedir cotización", qFor: "Para", name: "Nombre y apellido", phone: "Mejor teléfono", email: "Correo (opcional)", note: "¿Algo más? (gomas, lift, cuándo…)",
      ok: "Está bien que me llamen o me envíen un correo electrónico sobre esta solicitud.", qSend: "Enviar solicitud", qDone: "¡Listo! Nuestro equipo le contactará pronto. ¿Lo necesita ya? Llame al " + PHONE + ".",
      eName: "Escriba su nombre.", ePhone: "Escriba un número de 10 dígitos.", eOk: "Marque la casilla para que podamos comunicarnos con usted sobre esta solicitud.",
      bTitle: "Reservar cita", bWhere: "¿Dónde?", bShop: "En el taller de Sunrise", bMobile: "En mi ubicación", bSvc: "Servicio", bDate: "Día", bWin: "Hora",
      wins: { morning: "Mañana", midday: "Mediodía", afternoon: "Tarde", evening: "Noche", any: "Cualquier hora" }, bVeh: "Vehículo", vYear: "Año", vMake: "Marca", vModel: "Modelo",
      addr: "Dirección", zip: "Código postal", bNote: "Medida de goma, qué le pasa, algo más", bSms: "Envíenme textos sobre esta cita", bSend: "Enviar solicitud de cita",
      bDone: "¡Solicitud enviada! Nuestro equipo le llama o le escribe para confirmar la hora. ¿Lo necesita antes? Llame al " + PHONE + ".", bShopOnly: "Este servicio se hace en el taller.",
      eSvc: "Elija un servicio.", eDate: "Elija un día.", eVeh: "Escriba la marca y el modelo.", eAddr: "Escriba la dirección y el código postal de 5 dígitos.",
      fine: "Precio por rin. No incluye gomas, montaje, balanceo ni impuestos. Nuestro equipo confirma la medida antes de instalar.", close: "Cerrar chat",
      gEye: "Solo para miembros", gTitle: "Inicie sesión para hablar con un técnico", gText: "El Asistente Extreme Tires es gratis para los miembros. Cree su cuenta gratis con su número de celular, o inicie sesión, y empiece a preguntar.",
      gUp: "Crear cuenta gratis", gIn: "Iniciar sesión", gCall: "O llámenos al " + PHONE },
    /* Dec 25 2026 (Justin): the same languages as the website. Word list: tools/i18n/tr/BRIEF.md */
    ht: { open: "Mande yon teknisyen", dock: "Teknisyen", title: "Asistan Extreme Tires", sub: "Jant, kawotchou, lift ak reparasyon", year: "Ane", make: "Mak", model: "Modèl",
      hello: "Bonjou! Mande m nenpòt kesyon sou jant, kawotchou oswa lift kit. Ou gen pwoblèm ak machin nan? Teknisyen nou yo ap tcheke l, annik rele oswa pran yon randevou. Chwazi machin ou anlè a epi m ap montre ou jant ki bon pou li, ak pri yo.",
      ph: "Poze yon kesyon sou jant, kawotchou, lift…", send: "Voye", chips: ["Ki jant ki bon pou machin mwen?", "Leveling kit oswa lift kit?", "Ki gwosè kawotchou mwen bezwen?", "Pale ak yon moun", "Pran randevou"],
      quote: "Mande yon estimasyon", call: "Rele " + PHONE, book: "Pran randevou", wheels: "Gade tout jant yo", each: "chak", stock: { in_stock: "Disponib", low: "Pa rete anpil", call: "Rele pou nou verifye" },
      think: "N ap chèche nan katalòg nou an…", err: "Padon, nou pa t ka konekte ak katalòg la. Rele nou nan " + PHONE + ".",
      qTitle: "Mande yon estimasyon", qFor: "Pou", name: "Non ak siyati", phone: "Pi bon nimewo telefòn", email: "Imèl (si ou vle)", note: "Lòt bagay? (kawotchou, lift, kilè…)",
      ok: "Mwen dakò pou yo rele m oswa voye imèl ban mwen sou demann sa a.", qSend: "Voye demann mwen an", qDone: "Nou resevwa l. Ekip nou an ap kontakte ou byento. Ou bezwen l kounye a? Rele " + PHONE + ".",
      eName: "Tanpri ekri non ou.", ePhone: "Tanpri ekri yon nimewo telefòn 10 chif.", eOk: "Tanpri tcheke kare a pou nou ka kontakte ou sou demann sa a.",
      bTitle: "Pran randevou", bWhere: "Ki kote?", bShop: "Nan garaj Sunrise la", bMobile: "Kote mwen ye a", bSvc: "Sèvis", bDate: "Jou", bWin: "Lè",
      wins: { morning: "Maten", midday: "Midi", afternoon: "Apremidi", evening: "Aswè", any: "Nenpòt lè" }, bVeh: "Machin", vYear: "Ane", vMake: "Mak", vModel: "Modèl",
      addr: "Adrès", zip: "Kòd postal (ZIP)", bNote: "Gwosè kawotchou, ki pwoblèm, lòt detay", bSms: "Voye tèks ban mwen sou randevou sa a", bSend: "Voye demann randevou a",
      bDone: "Nou resevwa demann ou an. Ekip nou an ap rele ou oswa voye yon tèks pou konfime lè a. Ou bezwen l pi bonè? Rele " + PHONE + ".", bShopOnly: "Sèvis sa a fèt nan garaj nou an.",
      eSvc: "Tanpri chwazi yon sèvis.", eDate: "Tanpri chwazi yon jou.", eVeh: "Tanpri ekri mak ak modèl machin nan.", eAddr: "Tanpri ekri adrès la ak kòd postal 5 chif la.",
      fine: "Pri a se pou chak jant. Kawotchou, montaj, balansman ak taks pa ladan l. Ekip nou an verifye gwosè a anvan enstalasyon.", close: "Fèmen chat la",
      gEye: "Pou manm sèlman", gTitle: "Konekte pou pale ak yon teknisyen", gText: "Asistan Extreme Tires la gratis pou manm yo. Kreye kont gratis ou ak nimewo selilè ou, oswa konekte, epi kòmanse poze kesyon.",
      gUp: "Kreye kont gratis", gIn: "Konekte", gCall: "Oswa rele nou nan " + PHONE },
    pt: { open: "Fale com um técnico", dock: "Técnico", title: "Assistente Extreme Tires", sub: "Rodas, pneus, lifts e reparos", year: "Ano", make: "Marca", model: "Modelo",
      hello: "Olá! Pergunte o que quiser sobre rodas, pneus ou lift kits. Problema no carro? Nossos técnicos verificam, é só ligar ou agendar. Escolha seu veículo acima e eu mostro as rodas que servem nele, com preços.",
      ph: "Pergunte sobre rodas, pneus, lifts, reparos…", send: "Enviar", chips: ["Quais rodas servem no meu carro?", "Leveling kit ou lift kit?", "Qual medida de pneu eu preciso?", "Falar com uma pessoa", "Agendar visita"],
      quote: "Pedir orçamento", call: "Ligar " + PHONE, book: "Agendar visita", wheels: "Ver todas as rodas", each: "cada", stock: { in_stock: "Em estoque", low: "Poucas unidades", call: "Ligue para consultar" },
      think: "Consultando nosso catálogo…", err: "Desculpe, não consegui acessar o catálogo. Ligue para " + PHONE + ".",
      qTitle: "Pedir orçamento", qFor: "Para", name: "Nome e sobrenome", phone: "Melhor telefone", email: "E-mail (opcional)", note: "Algo mais? (pneus, lift, quando…)",
      ok: "Autorizo que me liguem ou enviem e-mail sobre este pedido.", qSend: "Enviar meu pedido", qDone: "Recebemos seu pedido. Nossa equipe entrará em contato em breve. Precisa agora? Ligue para " + PHONE + ".",
      eName: "Digite seu nome.", ePhone: "Digite um telefone com 10 dígitos.", eOk: "Marque a caixa para podermos falar com você sobre este pedido.",
      bTitle: "Agendar visita", bWhere: "Onde?", bShop: "Na loja de Sunrise", bMobile: "No meu endereço", bSvc: "Serviço", bDate: "Dia", bWin: "Horário",
      wins: { morning: "Manhã", midday: "Meio-dia", afternoon: "Tarde", evening: "Noite", any: "Qualquer horário" }, bVeh: "Veículo", vYear: "Ano", vMake: "Marca", vModel: "Modelo",
      addr: "Endereço", zip: "Código postal (ZIP)", bNote: "Medida do pneu, qual o problema, algo mais", bSms: "Envie mensagens de texto sobre esta visita", bSend: "Enviar pedido de agendamento",
      bDone: "Pedido enviado. Nossa equipe vai ligar ou enviar mensagem para confirmar o horário. Precisa antes? Ligue para " + PHONE + ".", bShopOnly: "Este serviço é feito na nossa loja.",
      eSvc: "Escolha um serviço.", eDate: "Escolha um dia.", eVeh: "Digite a marca e o modelo do veículo.", eAddr: "Digite o endereço e o código postal de 5 dígitos.",
      fine: "Preço por roda. Pneus, montagem, balanceamento e impostos não incluídos. Nossa equipe confirma a medida antes de instalar.", close: "Fechar chat",
      gEye: "Só para membros", gTitle: "Entre para falar com um técnico", gText: "O Assistente Extreme Tires é grátis para membros. Crie sua conta grátis com seu número de celular, ou entre, e comece a perguntar.",
      gUp: "Criar conta grátis", gIn: "Entrar", gCall: "Ou ligue para " + PHONE },
    fr: { open: "Demander à un technicien", dock: "Technicien", title: "Assistant Extreme Tires", sub: "Jantes, pneus, lifts et réparations", year: "Année", make: "Marque", model: "Modèle",
      hello: "Bonjour ! Posez-moi vos questions sur les jantes, les pneus ou les kits de rehausse. Un problème avec la voiture ? Nos techniciens la vérifieront, il suffit d'appeler ou de réserver. Choisissez votre véhicule ci-dessus et je vous montrerai les jantes qui lui conviennent, avec les prix.",
      ph: "Jantes, pneus, kits de rehausse, réparations…", send: "Envoyer", chips: ["Quelles jantes vont sur ma voiture ?", "Mise à niveau ou kit de rehausse ?", "Quelle dimension de pneu me faut-il ?", "Parler à une personne", "Prendre rendez-vous"],
      quote: "Demander un devis", call: "Appeler " + PHONE, book: "Prendre rendez-vous", wheels: "Voir toutes les jantes", each: "pièce", stock: { in_stock: "En stock", low: "Stock limité", call: "Appelez pour vérifier" },
      think: "Recherche dans notre catalogue…", err: "Désolé, impossible d'accéder au catalogue. Appelez-nous au " + PHONE + ".",
      qTitle: "Demander un devis", qFor: "Pour", name: "Prénom et nom", phone: "Meilleur numéro de téléphone", email: "E-mail (facultatif)", note: "Autre chose ? (pneus, lift, délai…)",
      ok: "J'accepte d'être contacté par téléphone ou par e-mail au sujet de cette demande.", qSend: "Envoyer ma demande", qDone: "Nous avons bien reçu votre demande. Notre équipe vous contactera sous peu. C'est urgent ? Appelez le " + PHONE + ".",
      eName: "Veuillez saisir votre nom.", ePhone: "Veuillez saisir un numéro de téléphone à 10 chiffres.", eOk: "Veuillez cocher la case pour que nous puissions vous contacter au sujet de cette demande.",
      bTitle: "Prendre rendez-vous", bWhere: "Où ?", bShop: "À l'atelier de Sunrise", bMobile: "À mon adresse", bSvc: "Service", bDate: "Jour", bWin: "Heure",
      wins: { morning: "Matin", midday: "Midi", afternoon: "Après-midi", evening: "Soir", any: "N'importe quand" }, bVeh: "Véhicule", vYear: "Année", vMake: "Marque", vModel: "Modèle",
      addr: "Adresse", zip: "Code postal (ZIP)", bNote: "Dimension des pneus, problème, autre détail", bSms: "Envoyez-moi des SMS au sujet de ce rendez-vous", bSend: "Envoyer la demande",
      bDone: "Demande envoyée. Notre équipe vous appellera ou vous écrira pour confirmer l'heure. Besoin plus tôt ? Appelez le " + PHONE + ".", bShopOnly: "Ce service se fait à notre atelier.",
      eSvc: "Veuillez choisir un service.", eDate: "Veuillez choisir un jour.", eVeh: "Veuillez saisir la marque et le modèle du véhicule.", eAddr: "Veuillez saisir l'adresse et le code postal à 5 chiffres.",
      fine: "Prix par jante. Pneus, montage, équilibrage et taxes non compris. Notre équipe confirme la compatibilité avant la pose.", close: "Fermer le chat",
      gEye: "Réservé aux membres", gTitle: "Connectez-vous pour parler à un technicien", gText: "L'Assistant Extreme Tires est gratuit pour les membres. Créez votre compte gratuit avec votre numéro de portable, ou connectez-vous, et posez vos questions.",
      gUp: "Créer un compte gratuit", gIn: "Se connecter", gCall: "Ou appelez-nous au " + PHONE }
  };
  var MORE = {   /* service names in the booking form (the team always gets the English name), and small lines */
    en: { veh: "My vehicle: ", cfp: "Call for price", lang: "Language", acts: "Happy to help. Send a quote request with your name and best phone number and our team will reach out, or give us a call." },
    es: { veh: "Mi vehículo: ", cfp: "Llame para el precio", lang: "Idioma", acts: "Con gusto. Pida una cotización con su nombre y su mejor número de teléfono y le contactamos, o llámenos.",
      svc: ["Gomas nuevas / instalación", "Reparación de goma ponchada", "Montaje y balanceo", "Rotación / revisión de gomas", "Cambio de aceite", "Frenos", "Alineación / suspensión", "A/C, TPMS o mecánica general", "Rines, reparación de rines o pintura de calipers", "Lift kits, proyectos, luces, bocinas o carritos de golf", "Flotas, camiones, cortadoras o minicargadores", "Carro cerrado con llave o batería descargada"] },
    ht: { veh: "Machin mwen: ", cfp: "Rele pou pri a", lang: "Lang", acts: "Avèk plezi. Voye yon demann estimasyon ak non ou ak pi bon nimewo telefòn ou epi ekip nou an ap kontakte ou, oswa rele nou.",
      svc: ["Kawotchou nèf / enstalasyon", "Reparasyon kawotchou kreve", "Montaj ak balansman", "Wotasyon / verifikasyon kawotchou", "Chanjman lwil", "Fren", "Aliyman / sispansyon", "A/C, TPMS oswa mekanik jeneral", "Jant, reparasyon jant oswa penti kalipè", "Lift kit, pwojè, limyè, klaksòn oswa machin gòlf", "Flòt, kamyon, tondèz oswa skid steer", "Machin fèmen ak kle a anndan oswa batri mouri"] },
    pt: { veh: "Meu veículo: ", cfp: "Ligue para saber o preço", lang: "Idioma", acts: "Com prazer. Envie um pedido de orçamento com seu nome e seu melhor telefone e nossa equipe entrará em contato, ou ligue para nós.",
      svc: ["Pneus novos / instalação", "Reparo de pneu furado", "Montagem e balanceamento", "Rodízio / verificação de pneus", "Troca de óleo", "Freios", "Alinhamento / suspensão", "Ar-condicionado, TPMS ou mecânica geral", "Rodas, reparo de rodas ou pintura de pinças", "Lift kits, projetos, iluminação, buzinas ou carros de golfe", "Frotas, caminhões, cortadores ou minicarregadeiras", "Carro trancado ou bateria descarregada"] },
    fr: { veh: "Mon véhicule : ", cfp: "Appelez pour le prix", lang: "Langue", acts: "Avec plaisir. Envoyez une demande de devis avec votre nom et votre meilleur numéro de téléphone et notre équipe vous contactera, ou appelez-nous.",
      svc: ["Pneus neufs / installation", "Réparation de crevaison", "Montage et équilibrage", "Permutation / vérification des pneus", "Vidange", "Freins", "Alignement / suspension", "Climatisation, TPMS ou mécanique générale", "Jantes, réparation de jantes ou peinture d'étriers", "Kits de rehausse, projets, éclairage, klaxons ou voiturettes de golf", "Flottes, camions, tondeuses ou chargeuses", "Véhicule verrouillé ou batterie à plat"] }
  };
  var NAMES = { en: "English", es: "Español", ht: "Kreyòl", pt: "Português", fr: "Français" }, IN_EN = { ht: "Haitian Creole", pt: "Portuguese", fr: "French" };
  /* The chat opens in the language the site is shown in (its 5-language menu). A language picked inside the chat holds for this
     tab until the site's own language changes. */
  function siteLang() {
    if (!STAFF) {
      try { var g = window.ETI18n && window.ETI18n.get && window.ETI18n.get(); if (T[g]) return g; } catch (e) {}
      try { var x = JSON.parse(localStorage.getItem("et_xlang")); if (x !== "en" && x !== "es" && T[x]) return x; } catch (e) {}
      try { var v = JSON.parse(localStorage.getItem("et_lang")); if (v === "es" || v === "en") return v; } catch (e) {}
    }
    var h = String(document.documentElement.lang || "").slice(0, 2).toLowerCase(); return T[h] ? h : "en";
  }
  function startLang() {
    var site = siteLang();
    try { var p = String(sessionStorage.getItem("et_chat_lang") || "").split(":"); if (T[p[0]] && (!p[1] || p[1] === site)) return p[0]; } catch (e) {}
    return site;
  }
  function saveLang() { try { sessionStorage.setItem("et_chat_lang", lang + ":" + siteLang()); } catch (e) {} }
  var lang = startLang();
  var S = { msgs: [], veh: { year: "", make: "", model: "" }, busy: false, quoteWheel: null, cfg: null };
  function t(k) { return T[lang][k]; }
  function mt(k) { return MORE[lang][k]; }
  /* bookings and quotes store English or Spanish; the other languages go in the notes, worded like the site's own forms */
  function dbLang() { return lang === "es" ? "es" : "en"; }
  function langNote() { return !STAFF && IN_EN[lang] ? "Customer language: " + IN_EN[lang] + " | " : ""; }
  function langBtn() {
    return '<span class="etc-ib etc-lg"><span aria-hidden="true">' + lang.toUpperCase() + ' \u25be</span><select data-lang aria-label="' + esc(mt("lang")) + '">' +
      Object.keys(NAMES).map(function (k) { return '<option value="' + k + '" lang="' + k + '"' + (k === lang ? " selected" : "") + '>' + NAMES[k] + '</option>'; }).join("") + '</select></span>';
  }
  /* Dec 17 2026 (Justin): the assistant is for signed-in customers only. The My Extreme Tires sign-in on /pages/my-account keeps
     its session in localStorage "et-acct-s" (same check as the members-only coupons). The server checks it too (401 sign_in). */
  var ACCT = "/pages/my-account";
  function sess() { try { var v = localStorage.getItem("et-acct-s") || ""; return v.length >= 32 && v !== sessionStorage.getItem("et_chat_dead") ? v : ""; } catch (e) { return ""; } }
  function needSignIn() { return !STAFF && !!(S.cfg && S.cfg.signin) && !KEY && !sess(); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function getJSON(url) { return fetch(url, { credentials: "omit" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  function money(n) { return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function gtag() { if (STAFF) return; try { if (window.gtag) window.gtag.apply(null, arguments); } catch (e) {} }

  getJSON(API + (KEY ? "?key=" + encodeURIComponent(KEY) : "")).then(function (c) { S.cfg = c; if (c && (c.enabled || c.preview || STAFF)) boot(); }).catch(function () {});

  function css() {
    var s = document.createElement("style");
    s.textContent = [
      ".etc,.etc *{box-sizing:border-box;font-family:Montserrat,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}",
      ".etc-fab{position:fixed;right:16px;bottom:calc(16px + var(--etc-lift,0px));z-index:2147483000;display:flex;align-items:center;gap:8px;background:#e3161b;color:#fff;border:0;border-radius:999px;padding:12px 18px 12px 14px;font-weight:800;font-size:14px;letter-spacing:.04em;text-transform:uppercase;font-style:italic;box-shadow:0 10px 28px rgba(0,0,0,.45);cursor:pointer}",
      ".etc-fab svg{width:24px;height:24px}.etc-fab:focus-visible,.etc button:focus-visible,.etc a:focus-visible,.etc select:focus-visible,.etc input:focus-visible,.etc textarea:focus-visible{outline:2px solid #FCD12A;outline-offset:2px}",
      ".etc-win{position:fixed;right:16px;bottom:calc(16px + var(--etc-lift,0px));z-index:2147483001;width:400px;max-width:calc(100vw - 24px);height:min(640px,calc(100dvh - 32px - var(--etc-lift,0px)));background:#0d0d0e;color:#f2f2f2;border:1px solid #2a2a2c;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.6)}",
      /* display:flex above beats the browser's own [hidden] rule: without this line the X does nothing in the signed-in chat */
      ".etc-win[hidden]{display:none!important}",
      "@media (max-width:560px){.etc-win{right:0;left:0;bottom:0;width:100%;max-width:none;height:100dvh;border-radius:0}}",
      ".etc-hd{display:flex;align-items:center;gap:10px;padding:12px 14px;background:linear-gradient(90deg,#1a0a0b,#0d0d0e);border-bottom:2px solid #e3161b}",
      /* full screen on phones: keep the X below the iPhone status bar / notch */
      "@media (max-width:560px){.etc-hd{padding-top:calc(12px + env(safe-area-inset-top,0px))}}",
      ".etc-hd b{display:block;font-style:italic;text-transform:uppercase;font-weight:900;letter-spacing:.03em;font-size:15px}.etc-hd small{color:#a9a9ad;font-size:11.5px}",
      ".etc-hd .sp{flex:1}.etc-lg{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;padding:0 9px;font-size:13px}.etc-lg:focus-within{outline:2px solid #FCD12A;outline-offset:2px}.etc-lg select{position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:16px;cursor:pointer;color:#111;background:#fff}.etc-ib{touch-action:manipulation;background:transparent;border:1px solid #3a3a3d;color:#f2f2f2;border-radius:8px;min-width:36px;height:36px;font-weight:800;cursor:pointer}",
      ".etc-veh{display:grid;grid-template-columns:76px 1fr 1fr;gap:6px;padding:10px 12px;border-bottom:1px solid #222}",
      ".etc-veh select{width:100%;height:40px;background:#1a1a1c;color:#f2f2f2;border:1px solid #333;border-radius:8px;padding:0 6px;font-size:14px}",
      ".etc-log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain}",
      ".etc-m{max-width:88%;padding:10px 12px;border-radius:12px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}",
      ".etc-m.u{align-self:flex-end;background:#e3161b;color:#fff;border-bottom-right-radius:4px}.etc-m.a{align-self:flex-start;background:#1c1c1e;border-bottom-left-radius:4px}",
      ".etc-m.dim{color:#a9a9ad;font-style:italic}",
      ".etc-cards{display:flex;gap:10px;overflow-x:auto;padding:2px 2px 6px;scroll-snap-type:x mandatory}.etc-cards::-webkit-scrollbar{height:4px}.etc-cards::-webkit-scrollbar-thumb{background:#333;border-radius:2px}",
      ".etc-card{flex:0 0 200px;scroll-snap-align:start;background:#161618;border:1px solid #2a2a2c;border-radius:12px;overflow:hidden;display:flex;flex-direction:column}",
      ".etc-card .im{height:130px;background:#fff center/contain no-repeat}.etc-card .bd{padding:9px 10px;display:flex;flex-direction:column;gap:4px;flex:1}",
      ".etc-card .nm{font-weight:800;font-size:13px;line-height:1.25}.etc-card .sz{font-size:12px;color:#bdbdc1}.etc-card .pr{font-size:17px;font-weight:900;color:#FCD12A}.etc-card .pr small{font-size:11px;color:#a9a9ad;font-weight:600}",
      ".etc-card .st{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#7bd88f}.etc-card .st.low{color:#FCD12A}.etc-card .st.call{color:#a9a9ad}",
      ".etc-card button{margin-top:auto;background:#e3161b;color:#fff;border:0;border-radius:8px;height:36px;font-weight:800;font-size:12.5px;cursor:pointer}",
      ".etc-acts{display:flex;flex-wrap:wrap;gap:6px}.etc-acts a,.etc-acts button{display:inline-flex;align-items:center;justify-content:center;min-height:38px;padding:0 14px;border-radius:999px;border:1.5px solid #e3161b;background:transparent;color:#fff;font-weight:800;font-size:12.5px;text-decoration:none;cursor:pointer}",
      ".etc-acts .pri{background:#e3161b}",
      ".etc-links{display:flex;flex-direction:column;gap:6px}.etc-links a{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:12px;background:#1d1d1d;border:1px solid #333;color:#fff;font-size:13px;font-weight:700;text-decoration:none;line-height:1.3}.etc-links a:after{content:'\\203A';margin-left:auto;color:#e3161b;font-size:18px}",
      ".etc-chips{display:flex;gap:6px;overflow-x:auto;padding:0 12px 8px}.etc-chips button{flex:none;background:#1a1a1c;border:1px solid #333;color:#ddd;border-radius:999px;padding:7px 12px;font-size:12.5px;cursor:pointer}",
      ".etc-in{display:flex;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom));border-top:1px solid #222}",
      ".etc-in input{flex:1;min-width:0;height:44px;background:#1a1a1c;color:#f2f2f2;border:1px solid #333;border-radius:10px;padding:0 12px;font-size:16px}",
      ".etc-in button{height:44px;padding:0 16px;background:#e3161b;color:#fff;border:0;border-radius:10px;font-weight:800;cursor:pointer}.etc-in button:disabled{opacity:.5}",
      ".etc-form{background:#161618;border:1px solid #2a2a2c;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;font-size:13.5px}",
      ".etc-form b{font-style:italic;text-transform:uppercase}.etc-form input,.etc-form textarea{width:100%;background:#0d0d0e;color:#f2f2f2;border:1px solid #333;border-radius:8px;padding:10px;font-size:16px}",
      ".etc-form label.ck{display:flex;gap:8px;align-items:flex-start;font-size:12.5px;color:#cfcfd3}.etc-form label.ck input{width:20px;height:20px;flex:none;margin:0}",
      ".etc-form select{width:100%;background:#0d0d0e;color:#f2f2f2;border:1px solid #333;border-radius:8px;padding:10px;font-size:16px}.etc-row{display:flex;gap:6px}.etc-row>*{min-width:0;flex:1}",
      ".etc-seg{display:flex;gap:6px}.etc-form .etc-seg button{flex:1;height:40px;background:#0d0d0e;color:#cfcfd3;border:1px solid #333;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer}.etc-form .etc-seg button.on{background:#e3161b;border-color:#e3161b;color:#fff}.etc-form .etc-seg button:disabled{opacity:.4;cursor:not-allowed}",
      ".etc-form .er{color:#ff6b6b;font-size:12.5px;min-height:0}.etc-form button{height:44px;background:#e3161b;color:#fff;border:0;border-radius:10px;font-weight:800;cursor:pointer}",
      ".etc-fine{font-size:11px;color:#8b8d92;padding:0 12px 6px}",
      ".etc-gate{flex:1;display:flex;flex-direction:column;justify-content:center;gap:12px;padding:24px 22px;text-align:center}.etc-gate .ey{color:#FCD12A;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase}",
      ".etc-gate h3{margin:0;font-size:21px;line-height:1.2;font-style:italic;text-transform:uppercase;font-weight:900}.etc-gate p{margin:0;color:#bdbdc1;font-size:14px;line-height:1.5}",
      ".etc-gate .lk{display:flex;align-items:center;justify-content:center;height:48px;border-radius:12px;font-weight:800;font-size:15px;text-decoration:none;text-transform:uppercase;letter-spacing:.03em}",
      ".etc-gate .up{background:#e3161b;color:#fff}.etc-gate .in{border:1.5px solid #e3161b;color:#fff}.etc-gate .tel{color:#a9a9ad;font-size:13px;text-decoration:underline}",
      ".etc-gate svg{width:44px;height:44px;margin:0 auto;color:#e3161b}",
      ".etc-win.full{position:fixed;inset:0;right:0;bottom:0;width:100%;max-width:none;height:100dvh;border:0;border-radius:0;animation:none}.etc-win.full [data-x]{display:none}",
      ".etc-staff{display:inline-block;margin-left:6px;background:#FCD12A;color:#0d0d0e;font-style:normal;font-size:10px;font-weight:900;letter-spacing:.06em;padding:2px 6px;border-radius:4px;vertical-align:2px}",
      /* "Ask a tech" sits inside the site's bottom bar; the floating button is only for pages with no bar */
      ".etc-fab[hidden]{display:none}.etc-dock{cursor:pointer;gap:6px!important}.etc-dock svg{width:20px;height:20px;flex:none}",
      ".etc-bar4{grid-template-columns:1fr 1fr 1.15fr 1.35fr!important}.etc-bar4>a{display:flex!important;align-items:center;justify-content:center;text-align:center;min-width:0;padding-left:4px!important;padding-right:4px!important;font-size:13px!important;letter-spacing:.03em!important;white-space:nowrap}.etc-bar4>.etc-dock{font-size:11px!important;line-height:1.15!important;letter-spacing:.02em!important;text-align:left!important;white-space:normal!important}",
      "@media (max-width:374px){.etc-bar4{gap:5px!important}.etc-bar4.etc-bar4.etc-bar4>a{font-size:11px!important;letter-spacing:0!important}.etc-bar4>.etc-dock svg{display:none}.etc-bar4>.etc-dock{text-align:center!important}}",
      "@media (prefers-reduced-motion:no-preference){.etc-win{animation:etcIn .18s ease-out}}@keyframes etcIn{from{transform:translateY(12px);opacity:0}to{transform:none;opacity:1}}"
    ].join("");
    document.head.appendChild(s);
  }
  var WHEEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5v7M12 14.5v7M2.5 12h7M14.5 12h7M5.3 5.3l4.9 4.9M13.8 13.8l4.9 4.9M18.7 5.3l-4.9 4.9M10.2 13.8l-4.9 4.9"/></svg>';

  var root, fab, win, log, ysel, msel, dsel, input, sendBtn, chipsEl;
  function lift() {   /* keep clear of the site's fixed bottom bar on phones */
    var h = 0;   /* phone quick-actions bar (#actionbar, .xbar on et-seo pages) and desktop sticky CTA bar (.etdc) */
    ["#actionbar", ".etdc", ".xbar"].forEach(function (sel) {
      var b = document.querySelector(sel); if (!b) return;
      var r = b.getBoundingClientRect(), cs = getComputedStyle(b);
      /* iPhone Safari floats the page over its own toolbar, so the bar can end well above innerHeight: allow for that gap */
      if (cs.display !== "none" && cs.visibility !== "hidden" && r.height && r.top < window.innerHeight && r.bottom >= window.innerHeight - 160) h = Math.max(h, Math.round(r.height));
    });
    document.documentElement.style.setProperty("--etc-lift", h + "px");
    place();
  }
  /* Dec 24 2026 (Justin: the button was in the way): "Ask a tech" is a button in the bottom bar, left of Book Now,
     so nothing floats over the page. If the site hides its bar for a moment (menu, booking steps) the button goes with it. */
  var docks = [];
  function dock() {
    ["#actionbar", ".xbar", ".etdc-a"].forEach(function (sel) {
      var bar = document.querySelector(sel); if (!bar || bar.querySelector(".etc-dock")) return;
      var like = bar.querySelector("a"), last = bar.lastElementChild; if (!like) return;
      var a = document.createElement("a"); a.className = like.className + " etc-dock"; a.setAttribute("role", "button"); a.setAttribute("data-no-i18n", ""); a.tabIndex = 0; a.setAttribute("aria-haspopup", "dialog");
      a.addEventListener("click", function (e) { e.preventDefault(); open(); });
      a.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
      bar.insertBefore(a, last); if (sel !== ".etdc-a") bar.classList.add("etc-bar4");
      docks.push(a);
    });
  }
  function shown(a) { return a.getClientRects().length > 0; }
  function place() { if (fab && !STAFF) fab.hidden = !!(win && !win.hidden) || docks.some(shown) || (docks.length > 0 && window.innerWidth <= 860); }
  function boot() {
    css();
    root = document.createElement("div"); root.className = "etc"; root.setAttribute("data-no-i18n", ""); document.body.appendChild(root);
    fab = document.createElement("button"); fab.type = "button"; fab.className = "etc-fab"; fab.setAttribute("aria-haspopup", "dialog");
    fab.addEventListener("click", open); root.appendChild(fab); if (!STAFF) dock(); paintFab();
    if (STAFF) { fab.hidden = true; open(); return; }
    watchSignIn();
    lift(); window.addEventListener("resize", lift); window.addEventListener("scroll", lift, { passive: true }); setTimeout(lift, 1500);
  }
  function paintFab() {
    fab.innerHTML = WHEEL + "<span>" + esc(t("open")) + "</span>";
    docks.forEach(function (a) {
      var sl = siteLang();
      if (IN_EN[sl]) { a.innerHTML = WHEEL + "<span>" + esc(T[sl].dock) + "</span>"; return; }
      a.innerHTML = WHEEL + '<span data-es="' + esc(T.es.dock) + '">' + esc(T[sl].dock) + "</span>";
      a.lastChild.__en = T.en.dock;   /* the site's EN/ES switch reads data-es and __en */
    });
  }
  function gate() {
    win.innerHTML = '<div class="etc-hd">' + '<img src="' + base + '/chat/et-rim.webp" alt="" width="36" height="36" style="width:36px;height:36px;flex:none;border-radius:50%">' + '<div><b>' + esc(t("title")) + '</b><small>' + esc(t("sub")) + '</small></div><span class="sp"></span>' +
      langBtn() + '<button type="button" class="etc-ib" data-x aria-label="' + esc(t("close")) + '">✕</button></div>' +
      '<div class="etc-gate"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>' +
      '<div class="ey">' + esc(t("gEye")) + '</div><h3>' + esc(t("gTitle")) + '</h3><p>' + esc(t("gText")) + '</p>' +
      '<a class="lk up" data-go href="' + ACCT + '?src=chat">' + esc(t("gUp")) + '</a><a class="lk in" data-go href="' + ACCT + '?src=chat">' + esc(t("gIn")) + '</a>' +
      '<a class="tel" href="' + TEL + '">' + esc(t("gCall")) + '</a></div>';
    win.querySelector("[data-x]").addEventListener("click", close);
    win.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
    win.querySelector("[data-lang]").addEventListener("change", function () { lang = this.value; saveLang(); gate(); paintFab(); });
    Array.prototype.forEach.call(win.querySelectorAll("[data-go]"), function (a) { a.addEventListener("click", function () { want(); gtag("event", "website_chat_signin_click", { button: a.classList.contains("up") ? "sign_up" : "log_in" }); }); });
    win.querySelector(".lk.up").focus();
    gtag("event", "website_chat_gate");
  }
  /* After "Sign up" / "Log in" the visitor is on the account page: open the chat by itself once the sign-in lands there. */
  function want() { try { sessionStorage.setItem("et_chat_want", String(Date.now())); } catch (e) {} }
  function watchSignIn() {
    var w = 0; try { w = Number(sessionStorage.getItem("et_chat_want") || 0); } catch (e) {}
    if (!w || Date.now() - w > 30 * 60e3) return;
    var n = 0, iv = setInterval(function () {
      if (++n > 900) { clearInterval(iv); return; }
      if (sess()) { clearInterval(iv); try { sessionStorage.removeItem("et_chat_want"); } catch (e) {} if (win) { win.remove(); win = null; } open(); }
    }, 2000);
  }
  function open() {
    if (win && win.getAttribute("data-gate") && !needSignIn()) { win.remove(); win = null; }
    if (win) { win.hidden = false; fab.hidden = true; if (input && !win.getAttribute("data-gate")) input.focus(); return; }
    fab.hidden = true; lang = startLang();   /* the site language may have changed since the page loaded */
    if (needSignIn()) {
      win = document.createElement("div"); win.className = "etc-win"; win.setAttribute("role", "dialog"); win.setAttribute("aria-label", t("title")); win.setAttribute("data-gate", "1");
      root.appendChild(win); gate(); return;
    }
    win = document.createElement("div"); win.className = "etc-win" + (STAFF ? " full" : ""); win.setAttribute("role", "dialog"); win.setAttribute("aria-label", t("title"));
    root.appendChild(win); draw(); gtag("event", "website_chat_open");
    if (!S.msgs.length) say("a", t("hello")).hello = true;
    loadYears();
  }
  function close() { if (STAFF) return; win.hidden = true; place(); (docks.filter(shown)[0] || fab).focus({ preventScroll: true }); if (win.getAttribute("data-gate")) { win.remove(); win = null; } }
  function draw() {
    win.innerHTML = '<div class="etc-hd">' + '<img src="' + base + '/chat/et-rim.webp" alt="" width="36" height="36" style="width:36px;height:36px;flex:none;border-radius:50%">' + '<div><b>' + esc(t("title")) + (STAFF ? ' <span class="etc-staff">STAFF</span>' : '') + '</b><small>' + esc(t("sub")) + '</small></div><span class="sp"></span>' +
      langBtn() + '<button type="button" class="etc-ib" data-x aria-label="' + esc(t("close")) + '">✕</button></div>' +
      '<div class="etc-veh"><select aria-label="' + esc(t("year")) + '" data-y><option value="">' + esc(t("year")) + '</option></select><select aria-label="' + esc(t("make")) + '" data-mk disabled><option value="">' + esc(t("make")) + '</option></select><select aria-label="' + esc(t("model")) + '" data-md disabled><option value="">' + esc(t("model")) + '</option></select></div>' +
      '<div class="etc-log" aria-live="polite"></div><div class="etc-fine">' + esc(t("fine")) + '</div><div class="etc-chips"></div>' +
      '<form class="etc-in"><input type="text" maxlength="500" autocomplete="off" placeholder="' + esc(t("ph")) + '" aria-label="' + esc(t("ph")) + '"><button type="submit">' + esc(t("send")) + '</button></form>';
    log = win.querySelector(".etc-log"); ysel = win.querySelector("[data-y]"); msel = win.querySelector("[data-mk]"); dsel = win.querySelector("[data-md]");
    input = win.querySelector(".etc-in input"); sendBtn = win.querySelector(".etc-in button"); chipsEl = win.querySelector(".etc-chips");
    win.querySelector("[data-x]").addEventListener("click", close);
    win.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
    win.querySelector("[data-lang]").addEventListener("change", function () { lang = this.value; saveLang(); var keep = S.msgs.slice(); if (keep[0] && keep[0].hello) keep[0].text = t("hello"); draw(); paintFab(); S.msgs = []; keep.forEach(function (m) { S.msgs.push(m); paint(m); }); refillVeh(); });
    win.querySelector(".etc-in").addEventListener("submit", function (e) { e.preventDefault(); var v = input.value.trim(); if (v) { input.value = ""; ask(v); } });
    ysel.addEventListener("change", function () { S.veh = { year: ysel.value, make: "", model: "" }; loadMakes(); });
    msel.addEventListener("change", function () { S.veh.make = msel.value; S.veh.model = ""; loadModels(); });
    dsel.addEventListener("change", function () { S.veh.model = dsel.value; if (S.veh.model) ask(mt("veh") + S.veh.year + " " + S.veh.make + " " + S.veh.model); });
    t("chips").forEach(function (c, i) { var b = document.createElement("button"); b.type = "button"; b.textContent = c; b.addEventListener("click", function () { if (i === 3) { showActs(["quote", "call"]); return; } if (i === 4) { bookForm({}); return; } ask(c); }); chipsEl.appendChild(b); });
    if (!STAFF || !matchMedia("(pointer:coarse)").matches) input.focus();
  }
  function opts(sel, list, label, val) { sel.innerHTML = '<option value="">' + esc(label) + '</option>' + list.map(function (x) { return '<option' + (String(x) === String(val) ? " selected" : "") + '>' + esc(x) + '</option>'; }).join(""); sel.disabled = !list.length; }
  var cache = {};
  function veh(qs) { return cache[qs] ? Promise.resolve(cache[qs]) : getJSON(VEH + (qs ? "?" + qs : "")).then(function (j) { cache[qs] = j; return j; }); }
  function loadYears() { veh("").then(function (j) { opts(ysel, (j.years || []).filter(function (y) { return y >= 1990; }), t("year"), S.veh.year); }).catch(function () {}); }
  function loadMakes() { opts(msel, [], t("make")); opts(dsel, [], t("model")); if (!S.veh.year) return; veh("year=" + S.veh.year).then(function (j) { opts(msel, j.makes || [], t("make"), S.veh.make); }).catch(function () {}); }
  function loadModels() { opts(dsel, [], t("model")); if (!S.veh.make) return; veh("year=" + S.veh.year + "&make=" + encodeURIComponent(S.veh.make)).then(function (j) { opts(dsel, j.models || [], t("model"), S.veh.model); }).catch(function () {}); }
  function refillVeh() { loadYears(); if (S.veh.year) veh("year=" + S.veh.year).then(function (j) { opts(msel, j.makes || [], t("make"), S.veh.make); }); if (S.veh.make) veh("year=" + S.veh.year + "&make=" + encodeURIComponent(S.veh.make)).then(function (j) { opts(dsel, j.models || [], t("model"), S.veh.model); }); }

  // Assistant text: escape first, then light markdown only (bold, bullets, headings). No links or raw HTML.
  function fmt(text) {
    return esc(text).split("\n").map(function (ln) {
      ln = ln.replace(/^\s*#{1,6}\s+/, "").replace(/^\s*[-*\u2022]\s+/, "\u2022 ");
      return ln.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/__(.+?)__/g, "<b>$1</b>").replace(/\*\*/g, "");
    }).join("\n");
  }
  function say(role, text, extra) { var m = { role: role, text: text, cards: extra && extra.cards, links: extra && extra.links, acts: extra && extra.acts }; S.msgs.push(m); paint(m); return m; }
  function paint(m) {
    var d = document.createElement("div"); d.className = "etc-m " + (m.role === "u" ? "u" : "a");
    if (m.role === "u") d.textContent = m.text; else d.innerHTML = fmt(m.text);
    log.appendChild(d);
    if (m.cards && m.cards.length) log.appendChild(cards(m.cards));
    if (m.links && m.links.length) log.appendChild(links(m.links));
    if (m.acts && m.acts.length) log.appendChild(acts(m.acts));
    log.scrollTop = log.scrollHeight;
  }
  function cards(list) {
    var w = document.createElement("div"); w.className = "etc-cards";
    list.forEach(function (c) {
      var el = document.createElement("div"); el.className = "etc-card";
      var st = c.stock === "in_stock" || c.stock === "low" ? c.stock : "call";
      el.innerHTML = '<div class="im"' + (c.image ? ' style="background-image:url(' + esc(JSON.stringify(String(c.image))) + ')"' : "") + ' role="img" aria-label="' + esc(c.name) + '"></div><div class="bd"><div class="nm">' + esc(c.name) + '</div>' +
        '<div class="sz">' + esc([c.size, c.boltPattern, c.offset != null ? (c.offset > 0 ? "+" : "") + c.offset + "mm" : "", c.finish].filter(Boolean).join(" · ")) + '</div>' +
        '<div class="pr">' + (c.price != null ? esc(money(c.price)) + ' <small>' + esc(t("each")) + '</small>' : '<small>' + esc(!c.priceLabel || /^call for price$/i.test(c.priceLabel) ? mt("cfp") : c.priceLabel) + '</small>') + '</div>' +
        '<div class="st ' + st + '">' + esc(t("stock")[st]) + '</div><button type="button">' + esc(t("quote")) + '</button></div>';
      el.querySelector("button").addEventListener("click", function () { S.quoteWheel = c; form(); });
      w.appendChild(el);
    });
    return w;
  }
  function links(list) {
    var w = document.createElement("div"); w.className = "etc-links";
    list.forEach(function (l) {
      if (!l || !/^https:\/\/(www\.)?extremetires\.com\//.test(String(l.url))) return;   // only our own site
      var a = document.createElement("a"); a.href = l.url; a.textContent = l.title; if (STAFF) { a.target = "_blank"; a.rel = "noopener"; }
      a.addEventListener("click", function () { gtag("event", "website_chat_link", { link_url: l.url }); });
      w.appendChild(a);
    });
    return w;
  }
  function acts(list) {
    var w = document.createElement("div"); w.className = "etc-acts";
    list.forEach(function (k) {
      var a;
      if (k === "quote") { a = document.createElement("button"); a.type = "button"; a.className = "pri"; a.textContent = t("quote"); a.addEventListener("click", form); }
      else if (k === "call") { a = document.createElement("a"); a.href = TEL; a.textContent = t("call"); a.addEventListener("click", function () { gtag("event", "website_chat_call"); }); }
      else if (k === "book") { a = document.createElement("button"); a.type = "button"; a.textContent = t("book"); a.addEventListener("click", function () { bookForm(S.lastBook || {}); }); }
      else if (k === "wheels") { a = document.createElement("a"); a.href = (S.cfg && S.cfg.wheelsUrl) || "https://extremetires.com/pages/wheels"; a.textContent = t("wheels"); if (STAFF) { a.target = "_blank"; a.rel = "noopener"; } }
      if (a) w.appendChild(a);
    });
    return w;
  }
  function showActs(list) { say("a", mt("acts"), { acts: list }); }

  function ask(text) {
    if (S.busy) return;
    say("u", text);
    S.busy = true; sendBtn.disabled = true;
    var wait = document.createElement("div"); wait.className = "etc-m a dim"; wait.textContent = t("think"); log.appendChild(wait); log.scrollTop = log.scrollHeight;
    var hist = S.msgs.filter(function (m) { return m.text && !m.form; }).slice(-14).map(function (m) { return { role: m.role === "u" ? "user" : "assistant", content: m.text }; });
    var v = S.veh.year && S.veh.make && S.veh.model ? { year: +S.veh.year, make: S.veh.make, model: S.veh.model } : null;
    staffTok().then(function (tok) { return fetch(API, { method: "POST", headers: { "content-type": "application/json" }, credentials: "omit", body: JSON.stringify({ messages: hist, vehicle: v, lang: lang, key: KEY || undefined, s: STAFF ? undefined : sess() || undefined, staff: tok || undefined }) }); })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401 && j && j.error === "sign_in") j.signin = true; return j; }); })
      .then(function (j) {
        wait.remove();
        if (STAFF && j && j.error === "staff") { say("a", lang === "es" ? "Tu sesión del app de personal terminó. Vuelve a entrar al app y abre Chatbot otra vez." : "Your staff app sign-in ended. Sign in to the staff app again, then open Chatbot."); return; }
        if (j && j.signin) { try { sessionStorage.setItem("et_chat_dead", sess()); } catch (e) {} win.innerHTML = ""; win.setAttribute("data-gate", "1"); gate(); return; }   /* session ended: back to the sign-in card */
        if (!j || !j.reply) { say("a", (j && j.reply) || t("err"), { acts: ["call"] }); return; }
        if (j.quoteWheel) S.quoteWheel = j.quoteWheel;
        say("a", j.reply, { cards: j.cards, links: j.links, acts: j.actions });
        if (j.form && j.form.type === "book") { S.lastBook = j.form; bookForm(j.form); }
        else if (j.form && j.form.type === "quote") form(j.form.notes);
        gtag("event", "website_chat_message", { mode: j.mode || "" });
      })
      .catch(function () { wait.remove(); say("a", t("err"), { acts: ["call"] }); })
      .then(function () { S.busy = false; sendBtn.disabled = false; });
  }

  function form(pre) {
    var old = log.querySelector(".etc-form"); if (old) old.remove();
    var w = S.quoteWheel, v = S.veh;
    var f = document.createElement("form"); f.className = "etc-form"; f.noValidate = true;
    f.innerHTML = '<b>' + esc(t("qTitle")) + '</b>' + (w || v.model ? '<div>' + esc(t("qFor")) + ': ' + esc([v.year, v.make, v.model].filter(Boolean).join(" ")) + (w ? (v.model ? " · " : "") + esc(w.name + (w.size ? " " + w.size : "") + (w.price != null ? " (" + money(w.price) + " " + t("each") + ")" : "")) : "") + '</div>' : "") +
      '<input name="name" autocomplete="name" placeholder="' + esc(t("name")) + '" aria-label="' + esc(t("name")) + '">' +
      '<input name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="' + esc(t("phone")) + '" aria-label="' + esc(t("phone")) + '">' +
      '<input name="email" type="email" autocomplete="email" placeholder="' + esc(t("email")) + '" aria-label="' + esc(t("email")) + '">' +
      '<textarea name="notes" rows="2" maxlength="300" placeholder="' + esc(t("note")) + '" aria-label="' + esc(t("note")) + '"></textarea>' +
      '<label class="ck"><input type="checkbox" name="ok"><span>' + esc(t("ok")) + '</span></label>' +
      '<input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px">' +
      '<div class="er" role="alert"></div><button type="submit">' + esc(t("qSend")) + '</button>';
    if (typeof pre === "string" && pre) f.querySelector("[name=notes]").value = pre.slice(0, 300);
    log.appendChild(f); log.scrollTop = log.scrollHeight; f.querySelector("[name=name]").focus();
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var g = function (n) { return f.querySelector("[name=" + n + "]"); }, er = f.querySelector(".er");
      var name = g("name").value.trim(), phone = g("phone").value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""), email = g("email").value.trim();
      if (name.length < 2) { er.textContent = t("eName"); return; }
      if (!/^[2-9]\d{9}$/.test(phone)) { er.textContent = t("ePhone"); return; }
      if (!g("ok").checked) { er.textContent = t("eOk"); return; }
      er.textContent = "";
      var bits = ["AT SHOP", "WEBSITE CHAT"], lastQ = S.msgs.filter(function (m) { return m.role === "u"; }).pop();
      if (w) bits.push("Wheel: " + [w.name, w.size, w.sku ? "SKU " + w.sku : "", w.price != null ? money(w.price) + " each" : ""].filter(Boolean).join(", "));
      if (lastQ && !w) bits.push("Asked: " + lastQ.text.slice(0, 160));
      if (g("notes").value.trim()) bits.push(g("notes").value.trim());
      var body = { kind: "quote", name: name, phone: phone, services: w ? "Wheels" : "Website chat question", location_type: "shop", timing: "Just pricing for now", notes: (langNote() + (STAFF ? "STAFF CHAT | " : "") + bits.join(" | ")).slice(0, 500),
        consent: true, lang: dbLang(), website: g("website").value };
      if (email) body.email = email;
      if (v.year) body.vehicle_year = String(v.year); if (v.make) body.vehicle_make = v.make; if (v.model) body.vehicle_model = v.model;
      var btn = f.querySelector("button[type=submit]"); btn.disabled = true;
      fetch(INTAKE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j && j.ok !== false, j: j }; }); })
        .then(function (x) {
          if (!x.ok) { er.textContent = (x.j && x.j.message) || t("err"); btn.disabled = false; return; }
          f.remove(); say("a", t("qDone"), { acts: ["call"] });
          gtag("event", "generate_lead", { form_name: "website_chat" });
          try {   /* where the visitor came from, filed on this request (same as the site's other forms) */
            var src = JSON.parse(localStorage.getItem("et_src_first") || sessionStorage.getItem("et_src_first") || "null") || {};
            src.form_name = STAFF ? "staff_chat" : "website_chat";
            fetch(SRC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: phone, email: email || undefined, source: src }) }).catch(function () {});
          } catch (e2) {}
        })
        .catch(function () { er.textContent = t("err"); btn.disabled = false; });
    });
  }

  // ---------- booking form: same booking-intake door and rules as the website's booking wizard (a request; staff confirm by phone) ----------
  var SVC_FALLBACK = [["new_tires", "New tires / tire installation"], ["flat_repair", "Flat tire repair"], ["mount_balance", "Mount & balance / tire balancing"],
    ["rotation_check", "Tire rotation / tire check"], ["oil_change", "Oil change"], ["brake_repair", "Brake repair", 1], ["alignment_suspension", "Alignment / suspension repair", 1],
    ["mechanical_ac_tpms", "A/C, TPMS or general mechanical"], ["wheels_rims", "Custom wheels, rim repair or caliper painting"], ["lift_custom", "Lift kits, custom builds, lighting, horns or golf carts"],
    ["fleet_equipment", "Fleet, semi, mower or skid steer service"], ["roadside_assist", "Vehicle lockout or battery jump start"]];
  var SHOP_ONLY = { brake_repair: 1, alignment_suspension: 1, mechanical_ac_tpms: 1, lift_custom: 1, wheels_rims: 1 };
  function bkCfg() {
    if (S.bk) return S.bk;
    S.bk = fetch(INTAKE + "?zip=33351", { credentials: "omit" }).then(function (r) { return r.json(); }).catch(function () { return {}; });
    return S.bk;
  }
  function nyDate(addDays) {
    var d = new Date(Date.now() + (addDays || 0) * 864e5);
    try { return d.toLocaleDateString("en-CA", { timeZone: "America/New_York" }); } catch (e) { return d.toISOString().slice(0, 10); }
  }
  function bookForm(pre) {
    pre = pre || {};
    var old = log.querySelector(".etc-form"); if (old) old.remove();
    var v = (S.veh && S.veh.year) ? S.veh : { year: pre.year || "", make: pre.make || "", model: pre.model || "" }, f = document.createElement("form"); f.className = "etc-form"; f.noValidate = true;
    var svcOpts = SVC_FALLBACK.map(function (x, i) { return '<option value="' + x[0] + '"' + (pre.service === x[0] ? " selected" : "") + '>' + esc((mt("svc") || [])[i] || x[1]) + '</option>'; }).join("");
    var winOpts = ["any", "morning", "midday", "afternoon", "evening"].map(function (k) { return '<option value="' + k + '"' + ((pre.window || "any") === k ? " selected" : "") + '>' + esc(t("wins")[k]) + '</option>'; }).join("");
    var inp = function (n, ph, extra) { return '<input name="' + n + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '"' + (extra || "") + '>'; };
    f.innerHTML = '<b>' + esc(t("bTitle")) + '</b>' +
      '<select name="svc" aria-label="' + esc(t("bSvc")) + '"><option value="">' + esc(t("bSvc")) + '…</option>' + svcOpts + '</select>' +
      '<div class="etc-seg" role="radiogroup" aria-label="' + esc(t("bWhere")) + '"><button type="button" data-w="shop">' + esc(t("bShop")) + '</button><button type="button" data-w="mobile">' + esc(t("bMobile")) + '</button></div>' +
      '<div class="so" style="display:none;font-size:12.5px;color:#ffd166">' + esc(t("bShopOnly")) + '</div>' +
      '<div class="etc-row"><input name="date" type="date" aria-label="' + esc(t("bDate")) + '" min="' + nyDate(0) + '" max="' + nyDate(30) + '"' + (pre.date ? ' value="' + esc(pre.date) + '"' : "") + '>' +
      '<select name="win" aria-label="' + esc(t("bWin")) + '">' + winOpts + '</select></div>' +
      '<div class="etc-row">' + inp("vy", t("vYear"), ' inputmode="numeric" maxlength="4" style="max-width:80px" value="' + esc(v.year || "") + '"') + inp("vm", t("vMake"), ' value="' + esc(v.make || "") + '"') + inp("vd", t("vModel"), ' value="' + esc(v.model || "") + '"') + '</div>' +
      '<div class="mob" style="display:none;flex-direction:column;gap:8px">' + inp("addr", t("addr"), ' autocomplete="street-address"') + inp("zip", t("zip"), ' inputmode="numeric" maxlength="5" autocomplete="postal-code"') + '</div>' +
      inp("name", t("name"), ' autocomplete="name"') + inp("phone", t("phone"), ' type="tel" inputmode="tel" autocomplete="tel"') + inp("email", t("email"), ' type="email" autocomplete="email"') +
      '<textarea name="notes" rows="2" maxlength="300" placeholder="' + esc(t("bNote")) + '" aria-label="' + esc(t("bNote")) + '"></textarea>' +
      '<label class="ck"><input type="checkbox" name="ok"><span>' + esc(t("ok")) + '</span></label>' +
      '<label class="ck sms" style="display:none"><input type="checkbox" name="sms"><span></span></label>' +
      '<input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px">' +
      '<div class="er" role="alert"></div><button type="submit">' + esc(t("bSend")) + '</button>';
    if (pre.notes) f.querySelector("[name=notes]").value = String(pre.notes).slice(0, 300);
    var g = function (n) { return f.querySelector("[name=" + n + "]"); }, where = pre.location === "mobile" ? "mobile" : "shop";
    function paintWhere() {
      var so = !!SHOP_ONLY[g("svc").value]; if (so) where = "shop";
      [].forEach.call(f.querySelectorAll(".etc-seg button"), function (b) { var on = b.getAttribute("data-w") === where; b.className = on ? "on" : ""; b.setAttribute("aria-pressed", on ? "true" : "false"); b.disabled = so && b.getAttribute("data-w") === "mobile"; });
      f.querySelector(".mob").style.display = where === "mobile" ? "flex" : "none";
      f.querySelector(".so").style.display = so ? "block" : "none";
    }
    [].forEach.call(f.querySelectorAll(".etc-seg button"), function (b) { b.addEventListener("click", function () { where = b.getAttribute("data-w"); paintWhere(); }); });
    g("svc").addEventListener("change", paintWhere); paintWhere();
    // Dec 15 2026: Google address suggestions on the street box (Places API New; pick = street + ZIP filled). The page's own ETAddrAC is used when it
    // has one (theme checkout), else ./et-addr-ac.js is loaded once from this host. Any failure = plain boxes, the form works as before.
    (function () {
      var a = g("addr"), z = g("zip"), go = function () { if (window.ETAddrAC) window.ETAddrAC.attach(a, { zip: z }); };
      if (window.ETAddrAC) return go();
      var s = document.getElementById("et-addr-ac-js");
      if (!s) { s = document.createElement("script"); s.id = "et-addr-ac-js"; s.src = base + "/chat/et-addr-ac.js"; s.async = true; document.head.appendChild(s); }
      s.addEventListener("load", go);
    })();
    bkCfg().then(function (c) {
      if (c && c.sms_consent_text) { var l = f.querySelector(".sms"); l.querySelector("span").textContent = c.sms_consent_text; l.style.display = "flex"; }
    });
    log.appendChild(f); log.scrollTop = log.scrollHeight;
    gtag("event", "website_chat_book_open");
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var er = f.querySelector(".er"), bad = function (m) { er.textContent = m; };
      var svc = g("svc").value, date = g("date").value, name = g("name").value.trim(), email = g("email").value.trim();
      var phone = g("phone").value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""), vm = g("vm").value.trim(), vd = g("vd").value.trim(), vy = g("vy").value.trim();
      if (!svc) return bad(t("eSvc"));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad(t("eDate"));
      if (!vm || !vd) return bad(t("eVeh"));
      var addr = g("addr").value.trim(), zip = g("zip").value.trim();
      if (where === "mobile" && (addr.length < 5 || !/^\d{5}$/.test(zip))) return bad(t("eAddr"));
      if (name.length < 2) return bad(t("eName"));
      if (!/^[2-9]\d{9}$/.test(phone)) return bad(t("ePhone"));
      if (!g("ok").checked) return bad(t("eOk"));
      er.textContent = "";
      var label = (SVC_FALLBACK.filter(function (x) { return x[0] === svc; })[0] || [svc, svc])[1];
      var bits = [where === "shop" ? "AT SHOP" : "MOBILE: service at customer location", "WEBSITE CHAT"];
      if (g("notes").value.trim()) bits.push(g("notes").value.trim());
      var body = { name: name, phone: phone, service_type: svc, services: label, location_type: where, pref_date: date, pref_window: g("win").value,
        address: where === "shop" ? "7712 W Oakland Park Blvd, Sunrise, FL" : addr, zip: where === "shop" ? "33351" : zip,
        vehicle_make: vm, vehicle_model: vd, notes: (langNote() + (STAFF ? "STAFF CHAT | " : "") + bits.join(" | ")).slice(0, 500), consent: true, sms_consent: g("sms").checked, lang: dbLang(), website: g("website").value };
      if (/^\d{4}$/.test(vy)) body.vehicle_year = vy;
      if (email) body.email = email;
      var btn = f.querySelector("button[type=submit]"); btn.disabled = true;
      fetch(INTAKE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j && j.ok !== false, j: j }; }); })
        .then(function (x) {
          if (!x.ok) { bad((x.j && x.j.message) || t("err")); btn.disabled = false; return; }
          f.remove(); say("a", t("bDone"), { acts: ["call"] });
          gtag("event", "generate_lead", { form_name: "website_chat_booking" });
          try {
            var src = JSON.parse(localStorage.getItem("et_src_first") || sessionStorage.getItem("et_src_first") || "null") || {};
            src.form_name = STAFF ? "staff_chat" : "website_chat_booking";
            fetch(SRC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: phone, email: email || undefined, source: src }) }).catch(function () {});
          } catch (e2) {}
        })
        .catch(function () { bad(t("err")); btn.disabled = false; });
    });
  }
})();
