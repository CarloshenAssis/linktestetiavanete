# Site da Tia Vanete na Cloudflare

O Worker `tiavanete-app` serve o site e atende os pedidos em `/api/`. O D1 `tiavanete-db` guarda materiais, comentários, configurações e contas. O R2 `tiavanete-materials` guarda as imagens, PDFs e outros arquivos. Os endereços públicos dos arquivos continuam os mesmos.

O painel fica em `/admin`. Tia Vanete pode entrar com o e-mail e a senha que já usava. No painel, **Trocar senha** atualiza a senha e encerra as sessões nos outros aparelhos.

## Testar no computador

Os comandos abaixo são para quem cuida do site. Use Node.js 24 ou mais recente. Com a exportação em `/workspace/supabase-export` e os pacotes instalados, execute os comandos abaixo.

```sh
npm run check
npm test
node scripts/build-import-sql.mjs
npm run build
npm run build:worker
npx wrangler d1 migrations apply DB --local
npx wrangler d1 execute DB --local --file /workspace/supabase-export/secrets/tiavanete-d1-import.sql
npx wrangler dev --local --port 8799
```

Em outro terminal, rode `scripts/smoke.sh http://localhost:8799`. Para testar também o painel, crie uma conta de teste no D1 local e passe o e-mail e o caminho de um arquivo privado com a senha como argumentos adicionais. Use `localhost` para o teste do cookie seguro. O R2 local começa vazio. Os arquivos já publicados continuam apontando para o R2 público.

## Publicar

1. Confira os nomes e vínculos do Worker, do banco e do bucket em `wrangler.jsonc`. Use um plano do Workers que tenha tempo de CPU suficiente para verificar as senhas bcrypt antigas.
2. Gere o site e o Worker com `npm run build` e `npm run build:worker`. A publicação usa `dist/client` e `worker-bundle/index.js`. O servidor que o Vite gera durante o build serve para montar o HTML inicial.
3. Aplique a migração com `npx wrangler d1 migrations apply DB --remote`. Antes da primeira importação, faça uma cópia do banco se ele já tiver dados. Na troca de hospedagem, combine uma pausa nas alterações do painel e confirme que a exportação está atualizada.
4. Só na carga inicial, execute `npx wrangler d1 execute DB --remote --file /workspace/supabase-export/secrets/tiavanete-d1-import.sql`. A carga apaga os dados atuais antes de importar. Guarde o SQL em local privado, pois ele contém os hashes das senhas.
5. Publique com `npx wrangler deploy worker-bundle/index.js --no-bundle`. Para publicar pela API da Cloudflare, envie `dist/client` com a API de Static Assets e use o token de envio dos assets no upload do módulo único `worker-bundle/index.js`. Configure os mesmos vínculos, variáveis e roteamento de assets de `wrangler.jsonc`.
6. Abra a página inicial e o painel no endereço `workers.dev`. Confira os materiais e o login antes de trocar o link divulgado.

## Redefinir a senha do painel

Se Tia Vanete esquecer a senha, quem cuida do site pode criar uma nova. Em Bash, gere um hash a partir da senha digitada.

```bash
read -rs -p 'Nova senha (pelo menos 10 caracteres): ' nova_senha
printf '\n'
printf '%s\n' "$nova_senha" | node scripts/hash-password.mjs
unset nova_senha
```

Em um arquivo privado chamado `reset.sql`, coloque o resultado no lugar de `COLE_O_HASH_AQUI` e informe o e-mail da conta.

```sql
UPDATE users SET password_hash = 'COLE_O_HASH_AQUI'
WHERE role = 'admin' AND email = 'EMAIL_DA_CONTA';

DELETE FROM sessions WHERE user_id IN (
  SELECT id FROM users WHERE role = 'admin' AND email = 'EMAIL_DA_CONTA'
);
```

Execute `npx wrangler d1 execute DB --remote --file CAMINHO_PRIVADO/reset.sql`. Apague o arquivo depois e informe a nova senha à Tia Vanete por um canal privado.

## Cópia de segurança do banco

```sh
umask 077
npx wrangler d1 export DB --remote --output CAMINHO_PRIVADO/tiavanete-backup.sql
```

A cópia do D1 contém dados de contas e sessões. Guarde-a em local privado. Os arquivos do R2 precisam de uma cópia própria.

## Backup no Google Drive (PR #4)

A branch `feat/espaco-backup-drive` precisa ser atualizada com rebase sobre esta migração. O painel deve pedir o token em `POST /api/auth/files-token` e enviá-lo como `Authorization: Bearer <token>` ao Worker `tiavanete-files`, só para as funções de backup. Configure o mesmo segredo `FILES_TOKEN_SECRET` nos dois Workers. O token dura dez minutos. O Worker de backup deve validar a assinatura, a validade e o papel `admin`.

## Endereço público (Vercel como proxy)

O endereço público continua **https://tiavanete.vercel.app**. O projeto da Vercel não roda mais o site: o `vercel.json` repassa todos os caminhos para o Worker `tiavanete-app.carloshen.workers.dev` e acrescenta o cabeçalho secreto `x-origin-secret` (variável `TV_PROXY_SECRET` na Vercel = segredo `PROXY_SECRET` no Worker). Com ele, o Worker confia no `x-real-ip` da Vercel para os limites de tentativas. O Worker aceita a origem `https://tiavanete.vercel.app` (variável `ALLOWED_ORIGINS`).

Os envios de arquivos não passam pela Vercel: o painel pede um token curto em `/api/auth/files-token` e envia o arquivo direto para `https://tiavanete-app.carloshen.workers.dev/api/files` (CORS liberado só para a origem acima).
