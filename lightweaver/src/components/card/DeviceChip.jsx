import { ELEMENT_NAMES } from '../../../data/element-names.js';

// Atomic number order, as in ELEMENT_NAMES. The mark is only an illustration
// of the display name. It never identifies a device or chooses a card.
const symbols = `H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar
  K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr
  Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe
  Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn
  Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og`.split(/\s+/);

export function DeviceChip({ title }) {
  const base = String(title ?? '').split(' · ')[0].trim().replace(/ \d+$/, '');
  const symbol = symbols[ELEMENT_NAMES.indexOf(base)] || Array.from(base)[0]?.toUpperCase() || '·';
  const pair = symbol.length > 1;
  return (
    <svg className="ct-device-chip" viewBox="0 0 44 44" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path strokeWidth="2.2" d="M13 2v5m6-5v5m6-5v5m6-5v5M13 37v5m6-5v5m6-5v5m6-5v5
        M2 13h5m-5 6h5m-5 6h5m-5 6h5m30-18h5m-5 6h5m-5 6h5m-5 6h5" />
      <path fill="currentColor" fillOpacity=".12" strokeWidth="1.5"
        d="M10 6h22l6 6v22q0 4-4 4H10q-4 0-4-4V10q0-4 4-4Z" />
      <path opacity=".65" d="M10 17v14q0 3 3 3h9m-6-24h14l4 4v13m-4 5h-3l-2 2" />
      <circle cx="11" cy="11" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="32" cy="32" r="1.5" />
      <text x="22" y={pair ? 27 : 28} data-pair={pair} textAnchor="middle" fill="currentColor" stroke="none">{symbol}</text>
    </svg>
  );
}
