// Endereço e chave pública do Supabase. A chave publicável é feita para ficar no navegador:
// quem protege os dados é o login e as regras de acesso (RLS) do banco.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);

export const SUPABASE_URL = local ? location.origin : 'https://rzmfmpprkitfywogdqmb.supabase.co';
export const SUPABASE_KEY = local ? 'chave-local' : 'sb_publishable_B1vo6PniF5KUDNO5TBor-Q_uI9yqXVe';
export const BUCKET = 'suprimentos-anexos';
export const AMBIENTE = local ? 'teste local' : '';
