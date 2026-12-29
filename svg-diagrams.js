'use strict';
const zones = ['ALP', 'TL', 'BTL'];
const zoneNames = ['Alpine', 'Treeline', 'Below treeline'];
const aspects = ['N','NE','E','SE','S','SW','W','NW'];
const likelihoods = ['Certain','Very likely','Likely','Possible','Unlikely'];
const sizes = [4,3.5,3,2.5,2,1.5,1];

function diamond(level) {
  const count = Math.max(0, (level || 1)-1);
  const marks = Array.from({length:count}, (_,i) =>
    `<path transform="translate(${24 + 5*(i-(count-1)/2)} 0)" d="M-1.8 25h3.6l-.6 8h-2.4zM-1.4 35h2.8v3h-2.8z"/>`).join('');
  return `<svg aria-hidden="true" viewBox="0 0 48 48" class="diamond">
    <path d="M24 2L46 24 24 46 2 24Z" fill="var(--danger)" stroke="#141414" stroke-width="1.8"/>
    <path d="M24 3L45 24H3Z" fill="white"/><path d="M3 24l12-11 5 3 6-5 8 6 3-1 8 8Z"/>
    <g fill="${level===5?'white':'black'}">${marks}</g></svg>`;
}

function rose(problem, mini=false) {
  const point = (r,a) => [90 + r*Math.sin(a*Math.PI/180), 90 - r*Math.cos(a*Math.PI/180)].map(v=>v.toFixed(2)).join(' ');
  let svg = '';
  aspects.forEach((aspect,i) => {
    const a = i*45;
    const [x,y] = point(80,a).split(' ');
    if (!mini) svg += `<text x="${x}" y="${y}" dy=".36em" text-anchor="middle">${aspect}</text>`;
    zones.forEach((zone,k) => {
      const inner = [0,24,44][k], outer = [24,44,65][k];
      const intensity = ['a','b'].includes(problem.rose?.[zone]?.[aspect]) ? problem.rose[zone][aspect] : '';
      const label = `${zoneNames[k]} · ${aspect} · ${({a:'Primary',b:'Secondary'})[intensity] || 'Unmarked'}`;
      const arc = inner ? `A${inner} ${inner} 0 0 0 ${point(inner,a-22.5)}` : '';
      svg += `<path class="sector ${intensity}" ${mini?'':`role="button" tabindex="0" aria-label="${label}"`}
        d="M${point(outer,a-22.5)}A${outer} ${outer} 0 0 1 ${point(outer,a+22.5)}L${point(inner,a+22.5)}${arc}Z"/>`;
    });
  });
  return `<svg class="rose" viewBox="${mini?'23 23 134 134':'0 0 180 180'}" ${mini?'aria-hidden="true"':'aria-label="Aspect and elevation" role="group"'}>${svg}</svg>`;
}

function ladder(label, values, active) {
  const safeActive = (Array.isArray(active) ? active : []).filter(v => values.includes(v));
  return `<div class="indicator"><b>${label}</b><svg viewBox="0 0 96 154" role="img" aria-label="${label} ${safeActive.join(', ')||'unmarked'}">
    ${values.map((v,i)=>{
      const h=154/values.length;
      return `<g transform="translate(0 ${i*h})" class="${safeActive.includes(v)?'on':''}">
      <rect x="1" width="94" height="${h-2}" rx="3"/><text x="48" y="${h/2-1}" dy=".35em" text-anchor="middle">${label==='Size'?'Size ':''}${v}</text></g>`;
    }).join('')}</svg></div>`;
}

function scene(local) {
  // A pair of original horizon profiles. Decorative only.
  const pine = 'M0 0l-4 10h2l-5 9h3l-5 9h18l-5-9h3l-5-9h2z';
  return `<svg class="scene" viewBox="0 0 280 100" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
    <circle cx="${local?211:179}" cy="38" r="20" fill="var(--sun)"/>
    <path fill="#bdd5e3" d="M0 100l51-36 11 4 25-16 7 3 12-10 38 24 33-15 33 4 30-23 40 22v43Z"/>
    ${local?`<path fill="#86aac2" d="M0 100Q72 89 139 32L149 26H168Q207 65 280 83V100Z"/>
    <path fill="#fff" d="M45 87L139 31 149 26H168L215 66 177 48 189 63 161 39 166 62 151 42 129 65 134 47 108 69 114 54Z"/>`:
    `<path fill="#749ab5" d="M0 100L83 62 93 64 133 31 140 32 156 14 192 55 206 51 228 33 280 74V100Z"/>
    <path fill="#fff" d="M48 79L83 62 93 64 133 31 140 32 156 14 192 55 167 36 174 51 151 32 145 50 137 42 102 75 110 60 87 73 83 68Z M183 71L228 33 244 47 227 41 218 55 217 49Z"/>`}
    <path fill="#436d88" d="M0 100Q52 78 90 83T175 79L227 64 280 69V100Z"/>
    <path fill="#244a64" d="M50 100L160 89 203 93 280 72V100Z"/>
    ${Array.from({length:23},(_,i)=>`<path fill="#244a64" transform="translate(${150+i*6} ${95-i*.8-(i%4+1)*(i+1)*.52}) scale(${(i%4+1)*(i+1)*.023})" d="${pine}"/>`).join('')}
  </svg>`;
}
