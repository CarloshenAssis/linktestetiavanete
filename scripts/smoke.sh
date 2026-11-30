#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 && $# != 3 ]]; then
  printf 'Uso: %s URL [e-mail-do-admin arquivo-com-a-senha]\n' "$0" >&2
  exit 2
fi

base=${1%/}
if [[ $# = 3 && ! "$base" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]]; then
  printf 'O teste que cria dados só pode rodar em localhost.\n' >&2
  exit 2
fi

umask 077
tmp=$(mktemp -d)
body=$tmp/body
headers=$tmp/headers
cookies=$tmp/cookies
file_path=
material_id=
comment_id=
logged_in=
csrf=(-H 'X-Requested-With: tiavanete' -H "Origin: $base")
json=(-H 'Content-Type: application/json')

cleanup() {
  local status=$?
  set +e
  if [[ -n "$logged_in" ]]; then
    local path
    for path in "${comment_id:+/api/comments/$comment_id}" "${material_id:+/api/materials/$material_id}" \
        "${file_path:+/api/files?path=$file_path}"; do
      if [[ -n "$path" ]]; then
        curl --noproxy '*' -fsS -b "$cookies" "${csrf[@]}" -X DELETE "$base$path" >/dev/null || status=1
      fi
    done
    curl --noproxy '*' -fsS -b "$cookies" "${csrf[@]}" -X POST "$base/api/auth/logout" >/dev/null || status=1
  fi
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT

request() {
  local expected=$1 method=$2 path=$3 code
  shift 3
  code=$(curl --noproxy '*' -sS -b "$cookies" -c "$cookies" -o "$body" -D "$headers" \
    -w '%{http_code}' -X "$method" "$@" "$base$path")
  if [[ "$code" != "$expected" ]]; then
    printf '%s %s retornou %s, esperado %s.\n' "$method" "$path" "$code" "$expected" >&2
    exit 1
  fi
}

check() {
  if ! jq -e "$@" "$body" >/dev/null; then
    printf 'Resposta inesperada no teste: %s\n' "$*" >&2
    exit 1
  fi
}

security_headers() {
  local name
  for name in Content-Security-Policy X-Content-Type-Options Referrer-Policy X-Frame-Options \
      Strict-Transport-Security Permissions-Policy; do
    rg -qi "^$name:" "$headers" || { printf 'Cabeçalho ausente: %s\n' "$name" >&2; exit 1; }
  done
}

for route in / /mensagens /imagens /pdfs /admin /auth; do
  request 200 GET "$route" -H 'Accept: text/html' -H 'Sec-Fetch-Mode: navigate'
  rg -qi '^content-type: text/html' "$headers"
  rg -qi '<html lang="pt-BR"' "$body"
  if [[ "$route" = / ]]; then
    security_headers
    cp "$body" "$tmp/shell"
  else
    cmp -s "$body" "$tmp/shell"
  fi
done

request 200 GET /api/materials
security_headers
rg -qi '^cache-control: no-store' "$headers"
check 'length == 146'
for entry in mensagens:1 imagens:2 pdfs:143; do
  category=${entry%:*}
  count=${entry#*:}
  request 200 GET "/api/materials?category=$category"
  check --arg category "$category" --argjson count "$count" 'length == $count and all(.[]; .category == $category)'
done
request 200 GET /api/settings
check 'keys == ["avatar_url", "verse_of_day"] and all(.[]; type == "string")'
printf 'Site, cabeçalhos, rotas, materiais e configurações: OK\n'

if [[ $# = 1 ]]; then exit 0; fi

email=$2
password_file=$3
wrong=$(jq -nc --arg email "$email" '{email:$email,password:"senha-errada-do-teste"}')
request 403 POST /api/auth/login "${json[@]}" --data-binary "$wrong"
request 401 POST /api/auth/login "${csrf[@]}" "${json[@]}" --data-binary "$wrong"
check '.error == "E-mail ou senha incorretos."'

node -e '
  const fs = require("node:fs");
  const password = fs.readFileSync(process.argv[2], "utf8").replace(/\r?\n$/, "");
  process.stdout.write(JSON.stringify({email: process.argv[1], password}));
' "$email" "$password_file" > "$tmp/login"
request 200 POST /api/auth/login "${csrf[@]}" "${json[@]}" --data-binary "@$tmp/login"
rm "$tmp/login"
logged_in=yes
rg -qi '^set-cookie: __Host-tv_session=' "$headers"
for flag in 'Secure' 'HttpOnly' 'SameSite=Lax' 'Path=/' 'Max-Age=2592000'; do
  rg -qi "^set-cookie:.*$flag" "$headers"
done
request 200 GET /api/auth/me
check --arg email "$email" '.user == {email:$email,role:"admin"}'
printf 'Login, sessão e bloqueio CSRF: OK\n'

request 200 GET /api/files/usage
used_before=$(jq -er '.used' "$body")
file_path="mensagens/smoke-$(node -e 'process.stdout.write(crypto.randomUUID())').txt"
request 200 PUT "/api/files?path=$file_path" "${csrf[@]}" -H 'Content-Type: text/plain' --data-binary 'Teste local'
check --arg path "$file_path" '.path == $path and .size == 11'
file_url=$(jq -er '.url' "$body")
request 200 GET /api/files/usage
check --argjson used "$used_before" '.used == ($used + 11) and .limit == 5368709120'

material=$(jq -nc --arg path "$file_path" --arg url "$file_url" \
  '{title:"Teste local",category:"mensagens",file_path:$path,file_url:$url,file_name:"smoke.txt",file_size:11,mime_type:"text/plain"}')
request 201 POST /api/materials "${csrf[@]}" "${json[@]}" --data-binary "$material"
material_id=$(jq -er '.id' "$body")
request 200 GET /api/materials
check --arg id "$material_id" 'length == 147 and any(.[]; .id == $id)'
request 200 POST "/api/materials/$material_id/like" "${csrf[@]}"
check '.likes_count == 1'
request 200 POST "/api/materials/$material_id/like" "${csrf[@]}"
check '.likes_count == 1'

request 201 POST "/api/materials/$material_id/comments" "${csrf[@]}" "${json[@]}" \
  --data-binary '{"author_name":"  Teste  ","content":"  Comentário local  "}'
comment_id=$(jq -er '.id' "$body")
request 200 GET "/api/materials/$material_id/comments"
check --arg id "$comment_id" 'length == 1 and .[0].id == $id and .[0].author_name == "Teste" and .[0].content == "Comentário local"'
request 200 DELETE "/api/comments/$comment_id" "${csrf[@]}"
comment_id=
request 200 GET "/api/materials/$material_id/comments"
check 'length == 0'

request 200 DELETE "/api/materials/$material_id" "${csrf[@]}"
material_id=
request 200 DELETE "/api/files?path=$file_path" "${csrf[@]}"
file_path=
request 200 GET /api/files/usage
check --argjson used "$used_before" '.used == $used'
request 200 GET /api/materials
check 'length == 146'
printf 'Arquivo, material, curtida única, comentário e limpeza: OK\n'

request 200 POST /api/auth/logout "${csrf[@]}"
request 200 GET /api/auth/me
check '.user == null'
logged_in=
printf 'Saída da conta: OK\n'
