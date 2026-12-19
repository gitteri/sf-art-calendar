import { SantaFeNeighborhood } from '../types/event';

/**
 * Deterministic, street-verified Santa Fe art district classifier.
 * Falls back to undefined if an address/venue doesn't confidently match a known district.
 */
export function classifyNeighborhood(
  venue: string,
  address?: string,
  city?: string
): SantaFeNeighborhood | undefined {
  const c = (city || '').toLowerCase();
  if (c && !c.includes('santa fe') && /(eldorado|tesuque|cerrillos|madrid|galisteo|lamy)/.test(c)) {
    return 'Around Santa Fe';
  }

  const addr = (address || '').toLowerCase();
  const ven = (venue || '').toLowerCase();
  const both = `${ven} ${addr}`;

  // Outlying Santa Fe / Southside / Eldorado / Richards Ave
  if (/(eldorado|avila rd|richards ave|jaguar dr|camino carlos rey|unity way|n\.?\s*chamisa|vista grande|sfcc|santa fe community college)/.test(both)) {
    return 'Around Santa Fe';
  }

  // Museum Hill / Old Pecos Trail corridor
  if (/(camino lejo|museum hill|old pecos trail|folk art|wheelwright|botanical garden|spanish colonial|indian arts & culture|children's museum|center for contemporary arts)/.test(both)) {
    return 'Museum Hill';
  }

  // Canyon Road & eastside Delgado / Monte Sol
  if (/(canyon rd|canyon road|camino del monte sol|delgado st|acequia madre)/.test(both)) {
    return 'Canyon Road';
  }

  // Railyard & Guadalupe / Baca St / Shoofly / West Manhattan
  if (/(guadalupe|paseo de peralta|shoofly|west manhattan|baca st|site santa fe|vladem|farmers market|pie projects|tai modern|lewallen|evoke|blue rain|zane bennett|charlotte jackson|museum of new mexico foundation)/.test(both)) {
    return 'Railyard & Guadalupe';
  }

  // Midtown, Siler, Rufina, St. Michaels, Agua Fria, All Trades, Luisa, Pacheco
  if (/(siler|rufina|st\.?\s*michaels|agua fria|all trades|calle marie|calle de comercio|luisa st|lena st|camino alire|san mateo|pacheco st|cerrillos|cerillos|meow wolf|house of eternal return|4kinship|relay|vital spaces|tumbleroot|paseo pottery|big happy|kouri)/.test(both)) {
    return 'Midtown & Siler';
  }

  // Plaza & Downtown core
  if (/(lincoln ave|palace ave|san francisco|johnson st|don gaspar|cathedral pl|marcy st|washington ave|grant ave|water st|alameda|history museum|nm museum of art|new mexico museum of art|mocna|hecho a mano|monroe gallery|heidi loewen|owings|lensic|king galleries|webster|antieau|dusk gallery|andrea fisher)/.test(both)) {
    return 'Plaza & Downtown';
  }

  return undefined;
}
