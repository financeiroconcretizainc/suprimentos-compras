// Leitor mínimo de .xlsx (sem dependências): abre o zip, lê as abas e devolve as linhas com os valores.
// Funciona no navegador e no Node 18+ (usa DecompressionStream). Fórmulas: usa o último valor calculado salvo no arquivo.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflar(dados) {
  const ds = new DecompressionStream('deflate-raw');
  const saida = new Response(new Blob([dados]).stream().pipeThrough(ds));
  return new Uint8Array(await saida.arrayBuffer());
}

async function abrirZip(buf) {
  const b = new Uint8Array(buf);
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (u32(b, i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new Error('Arquivo não é uma planilha .xlsx válida.');
  const total = u16(b, fim + 10);
  let p = u32(b, fim + 16);
  const arquivos = {};
  const dec = new TextDecoder();
  for (let k = 0; k < total; k++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('Planilha corrompida.');
    const metodo = u16(b, p + 10), tam = u32(b, p + 20), nLen = u16(b, p + 28), xLen = u16(b, p + 30), cLen = u16(b, p + 32), local = u32(b, p + 42);
    const nome = dec.decode(b.subarray(p + 46, p + 46 + nLen));
    arquivos[nome] = { metodo, tam, local };
    p += 46 + nLen + xLen + cLen;
  }
  return async (nome) => {
    const a = arquivos[nome];
    if (!a) return null;
    const ini = a.local + 30 + u16(b, a.local + 26) + u16(b, a.local + 28);
    const bruto = b.subarray(ini, ini + a.tam);
    const dados = a.metodo === 0 ? bruto : await inflar(bruto);
    return dec.decode(dados);
  };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m));
const textos = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => desescapar(m[1])).join('');
const atributo = (tag, nome) => { const m = tag.match(new RegExp(`\\s${nome}="([^"]*)"`)); return m ? desescapar(m[1]) : null; };

function colunaIndice(ref) {
  const letras = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const c of letras) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

// Devolve { abas: { 'Nome da aba': [[valor, valor, ...], ...] }, ordem: [nomes] }
export async function lerXlsx(buf) {
  const ler = await abrirZip(buf);
  const wb = await ler('xl/workbook.xml');
  if (!wb) throw new Error('Arquivo não é uma planilha .xlsx válida.');
  const rels = (await ler('xl/_rels/workbook.xml.rels')) || '';
  const alvo = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) alvo[atributo(m[0], 'Id')] = atributo(m[0], 'Target');
  const compartilhadas = [];
  const ss = await ler('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) compartilhadas.push(textos(m[1]));

  const abas = {}, ordem = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = atributo(m[0], 'name');
    let t = alvo[atributo(m[0], 'r:id')] || '';
    t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    const xml = await ler(t);
    if (!xml) continue;
    const linhas = [];
    for (const lm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const r = parseInt(atributo(lm[0], 'r'), 10) - 1;
      const linha = [];
      for (const cm of lm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = atributo(cm[0], 'r'), tipo = atributo(cm[0], 't'), corpo = cm[2] || '';
        const v = corpo.match(/<v>([\s\S]*?)<\/v>/);
        let valor = null;
        if (tipo === 's' && v) valor = compartilhadas[+v[1]] ?? null;
        else if (tipo === 'inlineStr') valor = textos(corpo);
        else if (tipo === 'str' && v) valor = desescapar(v[1]);
        else if (tipo === 'b' && v) valor = v[1] === '1';
        else if (tipo === 'e') valor = null;
        else if (v) valor = Number(v[1]);
        if (valor === '' ) valor = null;
        if (ref) linha[colunaIndice(ref)] = valor;
      }
      linhas[r] = linha;
    }
    abas[nome] = Array.from(linhas, (l) => l || []);
    ordem.push(nome);
  }
  return { abas, ordem };
}

// Número de série do Excel (dias desde 30/12/1899) ou texto dd/mm/aaaa → 'aaaa-mm-dd'
export function dataExcel(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) { const a = m[3].length === 2 ? '20' + m[3] : m[3]; return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}-01`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
