#!/bin/sh
# Vercel build (vercel.json buildCommand is capped at 256 chars, so the steps live here).
set -e
mkdir -p out
cp site/index.html out/index.html
cp -r site/media out/media
cp -r site/chat out/chat
cp -r site/scan out/scan
cp -r site/i18n out/i18n                     # extremetires.com languages (Kreyòl, Português, Français, Español)
cp -r site/fit out/fit                         # "Fits your vehicle" + Good/Better/Best tires on the product pages
cp -r site/pay out/pay                       # pay.extremetires.com card + Apple Pay page (root rewrites to /pay/)
mkdir -p out/.well-known                     # Clover's Apple Pay domain file lives in site/.well-known/ once downloaded
if ls site/.well-known/* >/dev/null 2>&1; then cp site/.well-known/* out/.well-known/; fi
node seo/build-seo.js out
