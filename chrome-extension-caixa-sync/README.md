# Extensão Chrome/Edge — Sincronizador CAIXA (Operador White-Label)

Esta extensão permite que o **administrador da plataforma** atualize a base de imóveis da Caixa Econômica Federal em **2 cliques**, aproveitando a sessão legítima do próprio navegador brasileiro — sem expor botões de importação de CSV aos usuários finais dos tenants White-Label.

> **Nota de conformidade:** A extensão não automatiza nem contorna CAPTCHAs ou WAFs. Ela apenas lê o arquivo CSV dentro da página oficial da CAIXA já aberta e validada normalmente por você no navegador.

---

## 1. Pré-requisito no Servidor (Vercel)
Configure a variável de ambiente no painel da Vercel (Settings → Environment Variables):
- `ADMIN_SECRET_KEY`: defina uma senha forte exclusiva do operador (ex.: gere 32 caracteres aleatórios).

*(Não exponha essa chave em variáveis `VITE_*` nem no frontend).*

---

## 2. Como Instalar no Google Chrome ou Microsoft Edge (1 vez)
1. Abra `chrome://extensions` (Chrome) ou `edge://extensions` (Edge).
2. Ative a chave **Modo do desenvolvedor** (*Developer mode*) no canto superior direito.
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione esta pasta: `d:\G2Auction\chrome-extension-caixa-sync`.
5. Fixe o ícone da extensão na barra do navegador para acesso rápido.

---

## 3. Como Usar no Dia a Dia (2 Cliques)
1. Abra no navegador a página oficial:
   `https://venda-imoveis.caixa.gov.br/sistema/download-lista.asp`
   *(aguarde a página carregar normalmente no seu navegador)*.
2. Clique no ícone **G2Auction — Sincronizador CAIXA (Admin)**.
3. Na primeira vez, informe:
   - **URL da Plataforma**: ex. `https://seu-dominio.vercel.app`
   - **Chave Admin**: o valor de `ADMIN_SECRET_KEY` configurado na Vercel
4. Escolha o escopo (**UF única**, **Principais (6 UFs)** ou **Nacional — `Lista_imoveis_geral.csv`**) e clique em **Sincronizar com a Plataforma**.

Todos os imóveis e tenants White-Label conectados ao mesmo Supabase passam a enxergar a base atualizada imediatamente!
