# Website translation brief: Extreme Tires (tire shop, Sunrise, Florida)
Each input line is `ID|English`. Write the output file with one line per translated entry: `ID|translation`. Nothing else in the file.

Rules
1. Keep every `{0}`, `{1}` ... exactly once each. They are numbers (prices, dates, sizes, phone parts). You may move them. `({0}) {1}-{2}` is a phone number: keep that shape. `{0}R{1}` is a tire size.
2. Keep every tag `<a>..</a>`, `<b>..</b>`, `<c/>` exactly once, same letters, same nesting. Move them with the words they wrap.
3. Keep leading/trailing symbols (→ › ✓ · : … ▾). Do not add line breaks. Do not use the `|` character.
4. SKIP the line (write nothing) when it is a brand, model, person, city or street name, a customer's review in the first person, code, or text that is not English. Also skip when the translation would be identical.
5. Lines that begin in lower case or end without punctuation are pieces that sit next to a link or a number. Translate them so they still read naturally in that spot.
6. Wording: clean, professional, direct. Short plain sentences. No slang, no hype, no invented facts. Do not add or remove any promise, price, condition or limit. Button labels stay short (they must fit on a phone).
7. Do not translate: Extreme Tires, Hero Pass, Kafene, Hunter, TPMS, Google, Instagram, brand names, city and road names, STOP, HELP, ZIP (may be explained), "Se habla español".
8. Weekdays and months are translated (Mon, Dec, etc.) in the short form.
9. Natural, correct native-level language with all accents. Reread your output for spelling before you finish.

Glossary
- ht (Haitian Creole, standard IPN spelling; address the customer as "ou"): tire kawotchou; wheel/rim jant; flat tire kawotchou kreve; alignment aliyman; balancing balansman; brakes fren; oil change chanjman lwil; quote estimasyon; book/appointment pran randevou / randevou; shop (place) garaj; cart panye; checkout peman; coupon koupon; manufacturer rebate ranbousman; warranty garanti; in stock disponib; suspension sispansyon; lift kit kit elevasyon; leveling kit kit nivelman; fleet flòt; vehicle veyikil; trip fee frè deplasman; mobile service sèvis mobil; rotation wotasyon; size gwosè; deal of n òf.
- pt (Brazilian Portuguese, "você"): tire pneu; wheel/rim roda (size: aro); flat tire pneu furado; alignment alinhamento; balancing balanceamento; brakes freios; oil change troca de óleo; quote orçamento; book agendar; appointment agendamento; shop loja (the workshop: oficina); cart carrinho; checkout pagamento; coupon cupom; rebate reembolso; warranty garantia; in stock em estoque; lift kit kit de elevação; leveling kit kit de nivelamento; fleet frota; trip fee taxa de deslocamento; mobile service serviço móvel; rotation rodízio; size medida; deal oferta.
- fr (French, "vous", understood by Haitian and Canadian readers): tire pneu; wheel/rim jante; flat tire crevaison / pneu crevé; alignment alignement des roues; balancing équilibrage; brakes freins; oil change vidange; quote devis; book réserver; appointment rendez-vous; shop atelier; cart panier; checkout paiement; coupon coupon; rebate remboursement; warranty garantie; in stock en stock; lift kit kit de rehausse; leveling kit kit de mise à niveau; fleet flotte; trip fee frais de déplacement; mobile service service mobile; rotation permutation; size dimension; deal offre.
- es (South Florida Spanish, "tú" to match the rest of the site): tire goma; wheel/rim rin (rines); flat tire goma ponchada; alignment alineación; balancing balanceo; brakes frenos; oil change cambio de aceite; quote cotización; book agendar; appointment cita; shop taller; cart carrito; checkout pago; coupon cupón; rebate reembolso; warranty garantía; in stock en existencia; lift kit kit de elevación; leveling kit kit de nivelación; fleet flota; trip fee cargo por viaje; mobile service servicio móvil; rotation rotación; size medida; deal oferta.

Method: read the input file, translate it yourself (no translation website or API), write the output file in 3 or 4 parts if long (append with a quoted heredoc), then run:
`node /root/w/src/check.js <input> <output>` and fix every line it reports. Do not open or change any other file. Reply with only: lines written, lines skipped, and anything you were unsure about (max 5 lines).
