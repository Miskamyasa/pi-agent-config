#!/bin/bash
set -euo pipefail
set +x
umask 077
root=${HOME:?}/.secrets/mtls
ca=$root/ca.crt
key=$root/ca.key
url=https://dozzle.paragraph.red/
work=

fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() { fail 'Usage: mtls.sh init | diagnose | verify | issue macbook|agents | renew macbook|agents | test [macbook|agents [renewal-directory]]'; }
exists() { [[ -e $1 || -L $1 ]]; }
required() { [[ -s $1 && -f $1 && ! -L $1 ]] || fail "Missing, empty or unsafe file: $1"; }
terminal() { [[ -t 0 ]] || fail 'Run this command in an interactive Mac terminal.'; }
cleanup() {
  if [[ -n $work ]]; then
    rm -f "$work"/{ca.key,ca.crt,client.key,client.csr,client.crt,macbook.p12,extensions.cnf}
    rmdir "$work"
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

# A hard link publishes a complete file without replacing an existing path.
publish() { ln "$1" "$2" || fail "Cannot create $2 without overwriting an existing file."; }
stage() { work=$(mktemp -d "$1/.mtls.XXXXXXXX"); }

check_ca() {
  required "$ca"
  openssl x509 -in "$ca" -noout -subject -dates
  openssl verify -check_ss_sig -CAfile "$ca" "$ca"
}

init_ca() {
  terminal
  mkdir -p "$root"
  if exists "$ca" || exists "$key"; then fail 'CA files already exist. Use diagnose.'; fi
  stage "$root"
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -aes-256-cbc -out "$work/ca.key"
  printf 'Confirm the CA passphrase to sign the CA certificate.\n'
  openssl req -x509 -new -key "$work/ca.key" -sha256 -days 3650 \
    -subj '/CN=Paragraph Private CA' -out "$work/ca.crt" \
    -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
    -addext 'keyUsage=critical,keyCertSign,cRLSign'
  openssl verify -check_ss_sig -CAfile "$work/ca.crt" "$work/ca.crt"
  publish "$work/ca.key" "$key"
  publish "$work/ca.crt" "$ca"
  printf 'CA created: %s\n' "$ca"
}

diagnose() {
  local actual expected
  terminal
  required "$key"
  required "$ca"
  printf 'Enter the original CA passphrase, not the P12 password.\n'
  actual=$(openssl pkey -in "$key" -pubout) || fail 'Cannot unlock ca.key. Check the CA passphrase and backup.'
  expected=$(openssl x509 -in "$ca" -pubkey -noout)
  [[ $actual == "$expected" ]] || fail 'The CA key and certificate do not match.'
  printf 'CA key and certificate match.\n'
  check_ca
}

profile() {
  case $1 in
    macbook) dir=$root; name=macbook; cn='Paragraph MacBook' ;;
    agents) dir=$root/agents; name=client; cn='Paragraph Agents' ;;
    *) usage ;;
  esac
  [[ ! -L $dir ]] || fail "Refusing symlink directory: $dir"
}

verify_client() {
  required "$1"
  openssl x509 -in "$1" -noout -subject -dates
  openssl verify -purpose sslclient -CAfile "$ca" "$1"
}

verify_all() {
  local item status=0
  check_ca
  for item in macbook agents; do
    profile "$item"
    if exists "$dir/$name.crt"; then
      verify_client "$dir/$name.crt" || status=1
    else
      printf '%s: no certificate at %s/%s.crt\n' "$item" "$dir" "$name"
    fi
  done
  return "$status"
}

export_p12() {
  local password again
  read -r -s -p 'New P12 export password: ' password </dev/tty
  printf '\n'
  [[ -n $password ]] || fail 'The P12 password cannot be empty.'
  read -r -s -p 'Repeat P12 export password: ' again </dev/tty
  printf '\n'
  [[ $password == "$again" ]] || fail 'The passwords differ.'
  openssl pkcs12 -export -in "$work/client.crt" -inkey "$work/client.key" \
    -name "$cn $(date +%Y-%m-%d)" -out "$work/macbook.p12" -passout fd:3 3<<<"$password"
  openssl pkcs12 -in "$work/macbook.p12" -noout -passin fd:3 3<<<"$password"
}

sign_client() {
  local action=$1 private serial
  profile "$2"
  terminal
  required "$key"
  check_ca
  openssl x509 -in "$ca" -noout -checkend $((1095 * 86400 + 300)) || fail 'CA expires too soon for a 1095-day certificate.'
  if [[ $action == renew ]]; then
    required "$dir/$name.crt"
    dir=$(mktemp -d "$root/$2-renewal.XXXXXXXX")
  else
    mkdir -p "$dir"
    if exists "$dir/$name.crt" || exists "$dir/$name.p12"; then fail 'Client files already exist. Use renew.'; fi
  fi
  stage "$dir"
  private=$work/client.key
  if exists "$dir/$name.key"; then
    [[ $name == client ]] || fail 'Existing Mac key found. Preserve it separately before issuing.'
    private=$dir/client.key
    required "$private"
    printf 'Using the existing agent key.\n'
    openssl rsa -in "$private" -passin pass: -check -noout
  else
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$private"
  fi
  openssl req -new -key "$private" -subj "/CN=$cn" -out "$work/client.csr"
  printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
    'extendedKeyUsage=clientAuth' > "$work/extensions.cnf"
  serial=$(openssl rand -hex 16)
  printf 'Enter the CA passphrase.\n'
  openssl x509 -req -in "$work/client.csr" -CA "$ca" -CAkey "$key" \
    -set_serial "0x$serial" -days 1095 -sha256 -extfile "$work/extensions.cnf" -out "$work/client.crt"
  verify_client "$work/client.crt"
  if [[ $name == macbook ]]; then
    export_p12
    publish "$work/macbook.p12" "$dir/macbook.p12"
  elif [[ $private == "$work/client.key" ]]; then
    publish "$private" "$dir/client.key"
  fi
  publish "$work/client.crt" "$dir/$name.crt"
  printf 'Signed and verified: %s/%s.crt\nDirectory: %s\n' "$dir" "$name" "$dir"
  if [[ $name == macbook ]]; then printf 'Import: %s/macbook.p12\n' "$dir"; fi
}

request() { curl -q -sS --connect-timeout 10 --max-time 30 "$@" "$url"; }
test_access() {
  local reply code
  local -a identity
  if [[ $# -gt 0 ]]; then
    profile "$1"
    if [[ $# == 2 ]]; then
      [[ ${2%/*} == "$root" && ${2##*/} == "$1-renewal."???????? && -d $2 && ! -L $2 ]] || fail 'Use the absolute renewal directory printed by renew.'
      dir=$2
    fi
  fi
  reply=$(request -w '\n%{http_code}')
  [[ $reply == *$'\n400' && $reply == *'No required SSL certificate was sent'* ]] || fail 'Missing-certificate rejection not confirmed.'
  printf 'SWAG rejected the anonymous request.\n'
  if [[ $# == 0 ]]; then printf 'Now check the MacBook identity in Safari.\n'; return; fi
  verify_client "$dir/$name.crt"
  if [[ $name == macbook ]]; then
    terminal
    required "$dir/macbook.p12"
    identity=(--cert-type P12 --cert "$dir/macbook.p12")
  else
    required "$dir/client.key"
    identity=(--cert "$dir/client.crt" --key "$dir/client.key")
  fi
  code=$(request "${identity[@]}" -o /dev/null -w '%{http_code}')
  [[ $code == 200 ]] || fail "Authenticated GET returned HTTP $code instead of 200."
  printf 'Authenticated GET: HTTP 200.\n'
}

[[ ! -L $root ]] || fail "Refusing symlink directory: $root"
case ${1:-} in
  init|diagnose|verify) [[ $# == 1 ]] || usage ;;
  issue|renew) [[ $# == 2 ]] || usage ;;
  test) [[ $# -le 3 ]] || usage ;;
  *) usage ;;
esac
case $(openssl version) in
  'OpenSSL 3.'*|'OpenSSL 4.'*) ;;
  *) fail 'Use OpenSSL 3 or 4, not LibreSSL.' ;;
esac
case $1 in
  init) init_ca ;;
  diagnose) diagnose ;;
  verify) verify_all ;;
  issue|renew) sign_client "$1" "$2" ;;
  test) shift; test_access "$@" ;;
esac
