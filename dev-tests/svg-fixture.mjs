// A drawing with no matching diagram template. Exercises paths, layers, CSS,
// repeated symbols, local references, multilingual labels and a second viewport.
export const customQuestion = "画一张山谷的剖面插画，标出山脊和河谷";
export const landscape =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320">' +
  "<title>山脊与河谷</title><desc>沿着山坡向下看，溪流穿过两座山之间的低地。</desc>" +
  "<style>.note {font: 500 18px sans-serif; fill: #24352e} .line{fill:none;stroke:#33453e;stroke-width:1.4}</style>" +
  "<defs>" +
  '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#d7e8e4"/><stop offset="1" stop-color="#fff5dc"/></linearGradient>' +
  '<clipPath id="cut"><rect x="10" y="10" width="620" height="300" rx="12"/></clipPath>' +
  '<path id="pine" d="M0 0l-9 22h5l-9 16h26L4 22h5Z" fill="#294a3d"/>' +
  '<marker id="pin" viewBox="0 0 10 10" markerWidth="5" markerHeight="5" refX="5" refY="5"><circle cx="5" cy="5" r="5" fill="#24352e"/></marker>' +
  '</defs><g clip-path="url(#cut)"><rect width="640" height="320" fill="url(#sky)"/>' +
  '<circle cx="435" cy="113" r="55" fill="#fff8db"/>' +
  '<path fill="#b3cbc0" d="M0 135 L112 98 165 126 261 70 380 139 456 109 528 139 640 88V320H0Z"/>' +
  '<path fill="#7c9e8e" d="M0 160 L107 119 202 158 264 136 377 193 485 134 536 140 640 83V320H0Z"/>' +
  '<path fill="#537967" d="M0 178L189 88 290 163 410 218 640 131V320H0Z"/>' +
  '<path fill="#90ab85" d="M0 162Q125 184 279 230T640 174V320H0Z"/>' +
  '<path fill="#e0efef" d="M410 220Q250 239 320 246T210 319H97Q340 251 290 248T410 220Z"/>' +
  '<use href="#pine" x="114" y="181"/><use xlink:href="#pine" x="135" y="191"/>' +
  '<g transform="translate(470 207) scale(1.5)"><use href="#pine"/><use href="#pine" x="17" y="-8"/></g></g>' +
  '<path class="line" d="M103 56H151L188 87" marker-end="url(#pin)"/><text class="note" x="53" y="61">山脊</text>' +
  '<path class="line" d="M403 280H355L320 247" marker-end="url(#pin)"/><text class="note" x="412" y="286">河谷</text></svg>';
