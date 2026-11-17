/** Scientific Tier: nominal room-temperature manufacturer density data, not acceptance limits. */
export const DENSITY_CATALOG = {
  'steel-304': {
    density: 7.90,
    designation: 'X5CrNi18-10 (1.4301 / AISI 304)',
    source: 'Outokumpu Core range datasheet, Table 7, Core 304/4301',
    url: 'https://www.outokumpu.com/-/media/files/products/core/outokumpu-core-range-datasheet.pdf',
    tier: 'Scientific',
  },
  // Historical application id: this entry has always been labelled CuZn39Pb3.
  // It is NOT a claim that CW614N and UNS C36000 are interchangeable grades.
  'brass-c360': {
    density: 8.47,
    designation: 'CuZn39Pb3 (CW614N)',
    source: 'KIPP, CuZn39Pb3 technical details, density [g/cm³]',
    url: 'https://www.kippusa.com/en-us/copper-zinc-alloy',
    tier: 'Scientific',
  },
  'brass-uns-c36000': {
    density: 8.50,
    designation: 'UNS C36000',
    source: 'Copper Development Association, C36000 physical properties, specific gravity at 68°F',
    url: 'https://alloys.copper.org/alloy/C36000',
    tier: 'Scientific',
  },
} as const;

export const DENSITY_CITATION = Object.values(DENSITY_CATALOG)
  .map((entry) => `${entry.tier} Tier: ${entry.source} (${entry.url})`).join('; ');
