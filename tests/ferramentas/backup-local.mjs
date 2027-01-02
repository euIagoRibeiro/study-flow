// Prova manual do backup (hospedagem, item 3): roda o ops/backup.sh e o
// ops/restaurar.sh de verdade, em contêineres postgres:17.11 numa rede própria:
// "origem" (SSL com uma CA de teste, as migrações e o seed, studyflow_backup
// com login e senha aleatória), "restaurado" (o servidor de serviço do job) e
// "sem-papeis" (um cluster onde studyflow_api e studyflow_backup não existem).
// "sem-supabase" (um cluster sem nenhum papel, só pro cenário do Supabase).
// Chave age descartável, CA e certificados numa pasta temporária apagada no fim,
// como os contêineres, a rede e a imagem com o age. Cenários: backup normal (o
// arquivo cifrado, a restauração sem os papéis falha e com o restaurar.sh bate
// com o dono), origem estilo Supabase (os 8 papéis de SUPABASE_ROLES e privilégios padrão
// citados pelo dump: sem eles a restauração falha, com o restaurar.sh passa, e um papel fora
// da lista faz a restauração falhar NOMEANDO o papel), gravação concorrente durante o backup, sslmode na URL, outra CA,
// tabela sem a política, política que não lê tudo, URL de outro papel; nenhuma
// saída mostra a senha nem a URL. Uso (raiz do repo, com o Docker):
//   node tests/ferramentas/backup-local.mjs
// --so-ensaio: só os cenários do ensaio da migração (ops/ensaio-migracao.sh, 0016, 0017, 0018 e 0019), sem os outros: 3 contêineres, mais leve
// --so-0017: só o ensaio da 0017 (implica --so-ensaio; pula as cópias do ensaio da 0016)
// --so-0018: só o ensaio da 0018 e a sequência dela no backup (implica --so-ensaio; pula as cópias da 0016 e da 0017)
// --so-0019: só o ensaio da 0019 (implica --so-ensaio; pula as cópias da 0016, da 0017 e da 0018)
// Casos de época: cada migração se ensaia com os casos da época dela (a 0018 com tests/banco/epocas/atividade-cases-0018.sql, cópia
// congelada; a mais nova com o arquivo vivo)
// OPS_DIR: uma cópia de ops/ (mutação)
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OPS = process.env.OPS_DIR ?? join(ROOT, 'ops')
const REAL_OPS = join(ROOT, 'ops')
const IMAGE = 'postgres:17.11'
const RUNNER = 'studyflow-backup-teste-runner'
const NET = 'studyflow-backup-teste'
const C = { origem: 'sfb-origem', restaurado: 'sfb-restaurado', semPapeis: 'sfb-sem-papeis', semSupabase: 'sfb-sem-supabase' }
const SO17 = process.argv.includes('--so-0017')
const SO18 = process.argv.includes('--so-0018')
const SO19 = process.argv.includes('--so-0019')
const ONLY = process.argv.includes('--so-ensaio') || SO17 || SO18 || SO19
if (ONLY) delete C.semPapeis
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${String(detail).slice(0, 400)})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const docker = (args, opts = {}) => spawnSync('docker', args, { encoding: 'utf8', ...opts })
const work = mkdtempSync(join(tmpdir(), 'studyflow-backup-'))
for (const d of ['certs', 'keys', 'out', 'sh', 'mig', 'bk', 'bk2', 'bk3', 'bk4', 'bk5', 'bk6', 'bk-old']) mkdirSync(join(work, d))
const pwBackup = randomBytes(18).toString('hex')
const pwPostgres = randomBytes(18).toString('hex')
const leaks = (text) => text.includes(pwBackup) || text.includes(pwPostgres) || /@(origem|outro-nome)/.test(text)
const backupUrl = (user = 'studyflow_backup', pw = pwBackup, db = 'postgres') => `postgresql://${user}:${pw}@origem:5432/${db}`
const RESTORE = 'postgresql://postgres@restaurado:5432/postgres?sslmode=disable'
const SEM_PAPEIS = 'postgresql://postgres@sem-papeis:5432/postgres?sslmode=disable'
const SEM_SUPABASE = 'postgresql://postgres@sem-supabase:5432/postgres?sslmode=disable'

// Roda no contêiner com o age; segredos só pelo ambiente do processo (-e NOME)
function inRunner(script, env = {}, opsDir = OPS) {
  const names = Object.keys(env)
  const args = ['run', '--rm', '--network', NET, '-v', `${opsDir}:/ops:ro`, '-v', `${join(work, 'certs')}:/certs:ro`,
    '-v', `${join(work, 'keys')}:/keys`, '-v', `${join(work, 'out')}:/out`, '-v', `${join(work, 'bk')}:/bk`, '-v', `${join(work, 'bk2')}:/bk2`, '-v', `${join(work, 'bk3')}:/bk3`, '-v', `${join(work, 'bk4')}:/bk4`, '-v', `${join(work, 'bk5')}:/bk5`, '-v', `${join(work, 'bk6')}:/bk6`,
    '-v', `${join(work, 'bk-old')}:/bk-old`, '-v', `${join(work, 'mig')}:/mig:ro`, '-v', `${join(ROOT, 'backend', 'migrations')}:/migrations:ro`,
    '-v', `${join(ROOT, 'tests', 'banco')}:/cases:ro`, ...names.flatMap((n) => ['-e', n]),
    RUNNER, 'bash', '-c', script]
  const r = docker(args, { env: { ...process.env, ...env } })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}
const runBackup = (over = {}, opsDir = OPS) => inRunner('bash /ops/backup.sh', {
  BACKUP_DATABASE_URL: backupUrl(), AGE_RECIPIENT: recipient, PGSSLROOTCERT: '/certs/ca.crt', RESTORE_URL: RESTORE, OUT: '/out', ...over,
}, opsDir)
const psqlOrigem = (sql) => docker(['exec', '-i', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { input: sql })
const ownerSums = () => docker(['exec', '-i', C.origem, 'bash', '-c',
  'source /ops-real/restauro-comum.sh; restored_sums "postgresql:///postgres?host=/var/run/postgresql&user=postgres"']).stdout.trim()
let recipient = ''

async function waitReady(name) {
  for (let i = 0; i < 90; i++) {
    const logs = docker(['logs', name])
    if (`${logs.stdout}${logs.stderr}`.includes('PostgreSQL init process complete') &&
      docker(['exec', name, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1']).status === 0) return
    await pause(1000)
  }
  throw new Error(`${name} não ficou pronto`)
}
function cleanup() {
  for (const n of Object.values(C)) docker(['rm', '-f', n])
  docker(['network', 'rm', NET])
  docker(['rmi', '-f', RUNNER])
}

try {
  for (const n of Object.values(C)) {
    if (docker(['ps', '-aq', '--filter', `name=^${n}$`]).stdout.trim()) throw new Error(`contêiner ${n} já existe`)
  }
  const build = docker(['build', '-q', '-t', RUNNER, '-'], {
    input: `FROM ${IMAGE}\nRUN apt-get update -qq && apt-get install -y -qq --no-install-recommends age >/dev/null && rm -rf /var/lib/apt/lists/*\n`,
  })
  if (build.status !== 0) throw new Error(`imagem com o age: ${build.stderr.slice(-300)}`)
  if (docker(['network', 'create', NET]).status !== 0) throw new Error('rede não criada')

  // CA de teste, outra CA, certificado de servidor só pra "origem"; chave age descartável
  const gen = docker(['run', '--rm', '-v', `${join(work, 'certs')}:/c`, '-w', '/c', RUNNER, 'sh', '-c', [
    'openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 30 -subj /CN=sf-teste-ca',
    'openssl req -x509 -newkey rsa:2048 -nodes -keyout outra.key -out outra.crt -days 30 -subj /CN=sf-outra-ca',
    'openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj /CN=origem',
    'printf "subjectAltName=DNS:origem\\n" > san.ext',
    'openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 30 -extfile san.ext',
    'printf "local all all trust\\nhostssl all all all scram-sha-256\\n" > pg_hba.conf', 'chmod 644 *'].join(' && ')])
  if (gen.status !== 0) throw new Error(`openssl: ${gen.stderr.slice(-300)}`)
  const keys = inRunner('age-keygen -o /keys/chave.txt 2>/dev/null && age-keygen -y /keys/chave.txt')
  recipient = keys.out.trim().split('\n').at(-1)
  if (!/^age1[0-9a-z]+$/.test(recipient)) throw new Error('chave age descartável não gerada')

  const up = (name, alias, extra) => {
    const r = docker(['run', '-d', '--name', name, '--network', NET, '--network-alias', alias, ...extra],
      { env: { ...process.env, POSTGRES_PASSWORD: pwPostgres } })
    if (r.status !== 0) throw new Error(`${name}: ${r.stderr.slice(-200)}`)
  }
  up(C.origem, 'origem', ['--network-alias', 'outro-nome', '-e', 'POSTGRES_PASSWORD', '-v', `${join(work, 'certs')}:/work:ro`,
    '-v', `${join(ROOT, 'backend')}:/b:ro`, '-v', `${REAL_OPS}:/ops-real:ro`, '-v', `${join(work, 'sh')}:/sh:ro`,
    '--entrypoint', 'sh', IMAGE, '-c',
    'mkdir -p /certs && cp /work/server.crt /work/server.key /work/pg_hba.conf /certs/ && chown postgres /certs/* && chmod 600 /certs/server.key && ' +
    'exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key -c hba_file=/certs/pg_hba.conf'])
  // (POSTGRES_PASSWORD vem do ambiente do docker, não da linha de comando)
  up(C.restaurado, 'restaurado', ['-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE])
  if (!ONLY) up(C.semPapeis, 'sem-papeis', ['-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE])
  up(C.semSupabase, 'sem-supabase', ['-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE])
  await Promise.all(Object.values(C).map(waitReady))

  for (const f of readdirSync(join(ROOT, 'backend', 'migrations')).sort()) {
    const r = docker(['exec', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-1', '-v', 'ON_ERROR_STOP=1', '-f', `/b/migrations/${f}`])
    if (r.status !== 0) throw new Error(`migração ${f}: ${r.stderr.slice(0, 200)}`)
  }
  const seed = docker(['exec', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '/b/seeds/dev_seed.sql'])
  if (seed.status !== 0) throw new Error(`seed: ${seed.stderr.slice(0, 200)}`)
  const role = psqlOrigem(`ALTER ROLE studyflow_backup LOGIN PASSWORD '${pwBackup}';`)
  if (role.status !== 0) throw new Error('papel de backup sem login')
  const olds = []
  if (!ONLY) {
    const roles = docker(['exec', C.semPapeis, 'psql', '-U', 'postgres', '-X', '-A', '-t', '-c',
      "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'studyflow_%'"]).stdout.trim()
    check('"sem-papeis" começa sem studyflow_api nem studyflow_backup', roles === '0', roles)

    // ---- 1. backup normal
    const before = ownerSums()
    const one = runBackup()
    check('backup normal: saída 0 e "OK: 19 tabelas"', one.code === 0 && /OK: 19 tabelas, \d+ linhas/.test(one.out), one.out)
    check('backup normal: conferência do restaurado 19 / 19 / 39', /= 19 19 39/.test(one.out), one.out)
    const files = readdirSync(join(work, 'out')).filter((f) => f.endsWith('.dump.age'))
    const file = files.at(-1)
    const head = file ? readFileSync(join(work, 'out', file)).subarray(0, 21).toString() : ''
    check('o arquivo sai cifrado (age-encryption.org/v1)', files.length === 1 && head === 'age-encryption.org/v1', `${files} ${head}`)
    const raw = file ? readFileSync(join(work, 'out', file)).toString('latin1') : ''
    check('o arquivo cifrado não contém texto do seed nem o cabeçalho do pg_dump',
      !raw.includes('PGDMP') && !raw.includes('Vestibular'), 'texto puro no arquivo')
    // Ponto 1: restaurar num cluster SEM os papéis quebra; com o restaurar.sh (que os cria) passa
    const bare = inRunner(
      `psql "${SEM_PAPEIS}" -X -q -c "CREATE DATABASE cru TEMPLATE template0" && ` +
      `psql "${SEM_PAPEIS.replace('/postgres?', '/cru?')}" -X -q -c "DROP SCHEMA public" && ` +
      `age -d -i /keys/chave.txt /out/${file} | pg_restore --exit-on-error --single-transaction -d "${SEM_PAPEIS.replace('/postgres?', '/cru?')}"`)
    check('restaurar SEM criar os papéis antes: falha com "role … does not exist"',
      bare.code !== 0 && /role "studyflow_(api|backup)" does not exist/.test(bare.out), bare.out)
    const restored = inRunner('bash /ops/restaurar.sh', { BACKUP_FILE: `/out/${file}`, AGE_IDENTITY: '/keys/chave.txt', RESTORE_URL: SEM_PAPEIS })
    const restoredSums = restored.out.split('\n').filter((l) => /^\w+ \d+ [0-9a-f]{32}$/.test(l)).join('\n')
    check('restaurar.sh no cluster sem os papéis: saída 0, 19 / 19 / 39', restored.code === 0 && /= 19 19 39/.test(restored.out), restored.out)
    check('restaurar.sh: contagem e md5 das 19 tabelas = as do DONO na origem',
      restoredSums === before && before.split('\n').length === 19, `${restoredSums.split('\n').length} linhas`)
    const made = docker(['exec', C.semPapeis, 'psql', '-U', 'postgres', '-X', '-A', '-t', '-c',
      "SELECT string_agg(rolname || ':' || rolcanlogin, ',' ORDER BY rolname) FROM pg_roles WHERE rolname LIKE 'studyflow_%'"]).stdout.trim()
    check('restaurar.sh criou os dois papéis SEM login', made === 'studyflow_api:false,studyflow_backup:false', made)

    // ---- 1b. origem estilo Supabase: os papéis e os privilégios padrão que um dump do Supabase cita (SUPABASE_ROLES, ops/restauro-comum.sh)
    const SB = ['anon', 'authenticated', 'service_role', 'supabase_admin', 'authenticator', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user']
    const sbHere = () => docker(['exec', C.semSupabase, 'psql', '-U', 'postgres', '-X', '-A', '-t', '-c',
      `SELECT string_agg(rolname || ':' || rolcanlogin, ',' ORDER BY rolname COLLATE "C") FROM pg_roles WHERE rolname IN (${SB.map((r) => `'${r}'`).join(',')})`]).stdout.trim()
    check('"sem-supabase" começa sem nenhum dos 8 papéis do Supabase', sbHere() === '', sbHere())
    const sbSetup = psqlOrigem(`${SB.map((r) => `CREATE ROLE ${r} NOLOGIN;`).join(' ')}
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
      GRANT SELECT ON public.tasks TO authenticator, supabase_auth_admin, supabase_storage_admin, dashboard_user;`)
    check('origem estilo Supabase preparada (8 papéis, privilégios padrão e GRANTs)', sbSetup.status === 0, sbSetup.stderr)
    const sbBackup = runBackup()
    check('backup da origem estilo Supabase: saída 0 e "OK: 19 tabelas" (o alvo de teste do backup.sh recebe os papéis)',
      sbBackup.code === 0 && /OK: 19 tabelas, \d+ linhas/.test(sbBackup.out), sbBackup.out)
    const sbFile = readdirSync(join(work, 'out')).filter((f) => f.endsWith('.dump.age')).sort().at(-1)
    const sbTarget = (db) => SEM_SUPABASE.replace('/postgres?', `/${db}?`)
    // Só os dois studyflow_* existem aqui: o 1º papel a faltar no dump TEM que ser um do Supabase
    const sbPre = docker(['exec', C.semSupabase, 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE ROLE studyflow_api NOLOGIN; CREATE ROLE studyflow_backup NOLOGIN;'])
    check('"sem-supabase" recebe só studyflow_api e studyflow_backup', sbPre.status === 0, sbPre.stderr)
    // Controle: um papel FORA da lista (cópia do ops/ sem o supabase_admin). A restauração falha e o erro NOMEIA o papel
    // (é o que torna a lista fácil de estender), no backup.sh e no restaurar.sh; os outros 7 ficam criados no cluster
    const opsSemAdmin = join(work, 'ops-sem-admin')
    mkdirSync(opsSemAdmin)
    for (const f of ['backup.sh', 'restaurar.sh', 'restauro-comum.sh']) {
      const text = readFileSync(join(OPS, f), 'utf8')
      writeFileSync(join(opsSemAdmin, f), f === 'restauro-comum.sh' ? text.replace(' supabase_admin ', ' ') : text)
    }
    const MISSING = /papel ausente no alvo de restauração: supabase_admin \(acrescente à lista SUPABASE_ROLES/
    const sbBackupMissing = runBackup({ RESTORE_URL: SEM_SUPABASE }, opsSemAdmin)
    check('backup.sh com papel fora da lista (supabase_admin): a restauração de teste FALHA e o erro nomeia o papel e a lista a estender',
      sbBackupMissing.code !== 0 && MISSING.test(sbBackupMissing.out), sbBackupMissing.out)
    const sbBare = inRunner(
      `psql "${SEM_SUPABASE}" -X -q -c "CREATE DATABASE cru2 TEMPLATE template0" && ` +
      `psql "${sbTarget('cru2')}" -X -q -c "DROP SCHEMA public" && ` +
      `age -d -i /keys/chave.txt /out/${sbFile} | pg_restore --exit-on-error --single-transaction -d "${sbTarget('cru2')}"`)
    check('restaurar SEM o supabase_admin no cluster: falha com "role … does not exist" de um papel do Supabase',
      sbBare.code !== 0 && new RegExp(`role "(${SB.join('|')})" does not exist`).test(sbBare.out), sbBare.out)
    const restoreEnv = { BACKUP_FILE: `/out/${sbFile}`, AGE_IDENTITY: '/keys/chave.txt', RESTORE_URL: SEM_SUPABASE }
    const sbMissing = inRunner('bash /ops/restaurar.sh', restoreEnv, opsSemAdmin)
    check('restaurar.sh com papel fora da lista (supabase_admin): a restauração FALHA e o erro nomeia o papel e a lista a estender',
      sbMissing.code !== 0 && MISSING.test(sbMissing.out), sbMissing.out)
    const sbRestored = inRunner('bash /ops/restaurar.sh', restoreEnv)
    const sbSums = sbRestored.out.split('\n').filter((l) => /^\w+ \d+ [0-9a-f]{32}$/.test(l)).join('\n')
    const ownerNow = ownerSums()
    check('restaurar.sh no cluster sem os papéis do Supabase: saída 0, 19 / 19 / 39 e somas = as do DONO',
      sbRestored.code === 0 && /= 19 19 39/.test(sbRestored.out) && sbSums === ownerNow && ownerNow.split('\n').length === 19, sbRestored.out)
    check('os 8 papéis do Supabase criados SEM login (os 7 que a restauração anterior deixou ficam como estavam)',
      sbHere() === [...SB].sort().map((r) => `${r}:false`).join(','), sbHere())
    const sbAgain = inRunner('bash /ops/restaurar.sh', restoreEnv)
    check('restaurar.sh de novo no mesmo cluster (os papéis já existem): saída 0 (IF NOT EXISTS)',
      sbAgain.code === 0 && /= 19 19 39/.test(sbAgain.out), sbAgain.out)

    // Controle negativo da comparação: uma linha alterada no restaurado faz o job falhar
    // nomeando as tabelas (sem a alteração, o backup normal acima passa)
    const tampered = runBackup({ RESTORE_TAMPER_SQL:
      "UPDATE tags SET name = name || ' (alterado)' WHERE id = (SELECT min(id::text)::uuid FROM tags); " +
      "UPDATE works SET title = title || ' (alterado)' WHERE id = (SELECT min(id::text)::uuid FROM works);" })
    check('controle negativo: linha alterada em tags e works no restaurado, o job FALHA nomeando as duas',
      tampered.code !== 0 && /controle negativo/.test(tampered.out) && /não bate com a origem \(contagem ou md5\): tags,works\s*$/m.test(tampered.out),
      tampered.out)

    // ---- 2. gravação concorrente durante o backup (o snapshot fecha a corrida)
    writeFileSync(join(work, 'sh', 'escritor.sh'),
      'i=0; while [ ! -f /tmp/parar ]; do i=$((i+1)); psql -U postgres -X -q -c "INSERT INTO tags (name, level) VALUES (\'escritor-$i\', 1)"; sleep 0.02; done\n')
    const count = () => Number(psqlOrigem("SELECT count(*) FROM tags WHERE name LIKE 'escritor-%';").stdout.trim())
    docker(['exec', '-d', C.origem, 'bash', '/sh/escritor.sh'])
    await pause(1500)
    const w0 = count()
    const two = runBackup()
    const w1 = count()
    docker(['exec', C.origem, 'touch', '/tmp/parar'])
    check(`gravação concorrente (${w1 - w0} inserções durante o backup): saída 0, restauração bate com o snapshot`,
      w1 - w0 >= 10 && two.code === 0 && /OK: 19 tabelas/.test(two.out), `${w1 - w0} inserções; ${two.out}`)

    // ---- 3. recusas
    const ssl = runBackup({ BACKUP_DATABASE_URL: `${backupUrl()}?sslmode=require` })
    check('sslmode na URL: recusa citando o parâmetro', ssl.code !== 0 && /parâmetro sslmode/.test(ssl.out), ssl.out)
    const ssl2 = runBackup({ BACKUP_DATABASE_URL: `${backupUrl()}?application_name=x&SSLROOTCERT=/x` })
    check('sslrootcert em maiúsculas depois de outro parâmetro: recusa', ssl2.code !== 0 && /parâmetro sslrootcert/.test(ssl2.out), ssl2.out)
    const wrongCa = runBackup({ PGSSLROOTCERT: '/certs/outra.crt' })
    check('outra CA: não conecta (verify-full)', wrongCa.code !== 0 && /não conectou à origem/.test(wrongCa.out), wrongCa.out)
    // Com o sslrootcert, o libpq trata require como verify-ca: só o nome separa os dois
    const wrongName = runBackup({ BACKUP_DATABASE_URL: backupUrl().replace('@origem:', '@outro-nome:') })
    check('CA certa, nome do host fora do certificado: não conecta (verify-full confere o nome)',
      wrongName.code !== 0 && /não conectou à origem/.test(wrongName.out), wrongName.out)
    psqlOrigem('CREATE TABLE public.sem_politica (id int); ALTER TABLE public.sem_politica ENABLE ROW LEVEL SECURITY; INSERT INTO public.sem_politica VALUES (1), (2), (3);')
    const noPolicy = runBackup()
    check('tabela com RLS e sem a política: recusa citando a tabela', noPolicy.code !== 0 && /sem a política backup_leitura.*sem_politica/.test(noPolicy.out), noPolicy.out)
    psqlOrigem('DROP TABLE public.sem_politica;')
    psqlOrigem("CREATE TABLE public.politica_falsa (id int); ALTER TABLE public.politica_falsa ENABLE ROW LEVEL SECURITY; INSERT INTO public.politica_falsa VALUES (1); CREATE POLICY backup_leitura ON public.politica_falsa FOR SELECT TO studyflow_backup USING (false);")
    const falsePolicy = runBackup()
    check('política backup_leitura que não lê tudo (USING false): recusa citando a tabela',
      falsePolicy.code !== 0 && /sem a política backup_leitura.*politica_falsa/.test(falsePolicy.out), falsePolicy.out)
    psqlOrigem('DROP TABLE public.politica_falsa;')
    psqlOrigem(`ALTER ROLE postgres PASSWORD '${pwPostgres}';`)
    const owner = runBackup({ BACKUP_DATABASE_URL: backupUrl('postgres', pwPostgres) })
    check('URL de outro papel (postgres): recusa', owner.code !== 0 && /não é do papel studyflow_backup/.test(owner.out), owner.out)

    olds.push(one, bare, restored, sbBackup, sbBackupMissing, sbBare, sbMissing, sbRestored, sbAgain, tampered, two, ssl, ssl2, wrongCa, wrongName, noPolicy, falsePolicy, owner)
  }

  // ---- 4. ensaio da migração (ops/ensaio-migracao.sh) com a 0016 de VERDADE, sobre um backup de um banco de ANTES dela
  const ens = []
  const MIG = '0016_add_note_to_time_entries.sql'
  const migText = readFileSync(join(ROOT, 'backend', 'migrations', MIG), 'utf8')
  const inPre = (args, opts) => docker(['exec', '-i', C.origem, 'psql', '-U', 'postgres', '-d', 'pre0016', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args], opts)
  const mkPre = docker(['exec', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-c', 'CREATE DATABASE pre0016'])
  if (mkPre.status !== 0) throw new Error(`banco pre0016: ${mkPre.stderr.slice(0, 200)}`)
  for (const f of readdirSync(join(ROOT, 'backend', 'migrations')).sort().filter((n) => n < '0016')) {
    const r = inPre(['-1', '-f', `/b/migrations/${f}`])
    if (r.status !== 0) throw new Error(`pre0016, migração ${f}: ${r.stderr.slice(0, 200)}`)
  }
  const seedPre = inPre(['-f', '/b/seeds/dev_seed.sql'])
  if (seedPre.status !== 0) throw new Error(`pre0016, seed: ${seedPre.stderr.slice(0, 200)}`)
  const hasNote = inPre(['-c', "SELECT count(*) FROM information_schema.columns WHERE table_name = 'time_entries' AND column_name = 'note'"]).stdout.trim()
  const setsCount = inPre(['-c', 'SELECT count(*) FROM exercise_sets']).stdout.trim()
  check('banco de antes da 0016: sem a coluna note e com séries de treino no seed (a cópia que apaga linhas precisa delas)',
    hasNote === '0' && Number(setsCount) > 0, `${hasNote} ${setsCount}`)

  const bkPre = runBackup({ BACKUP_DATABASE_URL: backupUrl('studyflow_backup', pwBackup, 'pre0016'), OUT: '/bk' })
  check('backup do banco de antes da 0016: saída 0 e "OK: 17 tabelas"', bkPre.code === 0 && /OK: 17 tabelas, \d+ linhas/.test(bkPre.out), bkPre.out)
  const bkNote = runBackup({ OUT: '/bk2' })
  check('backup de um banco que JÁ tem a coluna note: saída 0', bkNote.code === 0, bkNote.out)
  const pre = readdirSync(join(work, 'bk')).find((f) => f.endsWith('.dump.age')) ?? ''
  const withNote = readdirSync(join(work, 'bk2')).find((f) => f.endsWith('.dump.age')) ?? ''
  if (pre) copyFileSync(join(work, 'bk', pre), join(work, 'bk-old', 'studyflow-20260101-000000.dump.age'))
  const wrongKey = inRunner('age-keygen -o /keys/outra.txt 2>/dev/null; test -s /keys/outra.txt')
  ens.push(bkPre, bkNote, wrongKey)

  const ensaio = (over = {}, opsDir = OPS) => inRunner('bash /ops/ensaio-migracao.sh',
    { AGE_IDENTITY: '/keys/chave.txt', RESTORE_URL: SEM_SUPABASE, BACKUP_FILE: `/bk/${pre}`, ...over }, opsDir)
  const restauroDbs = () => Number(docker(['exec', C.semSupabase, 'psql', '-U', 'postgres', '-X', '-A', '-t', '-c',
    "SELECT count(*) FROM pg_database WHERE datname LIKE 'studyflow_restauro_%'"]).stdout.trim())
  const migCopy = (name, sql) => {
    if (sql === migText) throw new Error(`cópia ${name} igual à original`)
    // O nome da cópia começa pelo número da migration: é ele que escolhe o perfil do ensaio
    writeFileSync(join(work, 'mig', `0016_${name}.sql`), sql)
    return `/mig/0016_${name}.sql`
  }
  const failsOnly = (r, label) => r.code !== 0 && (r.out.match(/^REPROVADO:/gm) ?? []).length === 1 && label.test(r.out)

  if (!SO17 && !SO18 && !SO19) {
  // Caminho feliz: a pasta (o mais recente), a 0016 real e os casos de banco
  const dbs0 = restauroDbs()
  const happy = ensaio({ BACKUP_FILE: '', BACKUP_DIR: '/bk', MIGRATION_FILE: `/migrations/${MIG}`, CASES_FILE: '/cases/notas-cases.sql' })
  ens.push(happy)
  check('ensaio com a 0016 real, o mais recente da pasta e os casos: saída 0 e "OK: ensaio da migração: 17 tabelas"',
    happy.code === 0 && /OK: ensaio da migração: 17 tabelas, \d+ linhas, contagem e md5 iguais/.test(happy.out) && happy.out.includes(`backup: ${pre}`), happy.out)
  check('ensaio: os casos de banco deram "20 de 20" (falharam: 0) e a saída deles não traz FALHOU, OK nem DETAIL',
    /casos de banco: 20 de 20 \(falharam: 0\)/.test(happy.out) && !/^(OK  |FALHOU|DETAIL)/m.test(happy.out), happy.out)
  check('ensaio: o banco do ensaio foi descartado (nenhum studyflow_restauro_ a mais no servidor)',
    /banco do ensaio descartado: studyflow_restauro_/.test(happy.out) && restauroDbs() === dbs0, `${restauroDbs()} ${dbs0}`)
  check('ensaio: o texto do seed (Vestibular) e as senhas não aparecem na saída', !/Vestibular/.test(happy.out) && !leaks(happy.out), 'vazou')

  // Recusas do começo e falhas que não são "checagens"
  const noteBk = ensaio({ BACKUP_FILE: `/bk2/${withNote}` })
  check('backup que já tem a coluna note: recusa', noteBk.code !== 0 && /já tem a coluna note/.test(noteBk.out), noteBk.out)
  const oldBk = ensaio({ BACKUP_FILE: '/bk-old/studyflow-20260101-000000.dump.age' })
  check('backup com mais de 48 h: recusa', oldBk.code !== 0 && /mais de 48 h/.test(oldBk.out), oldBk.out)
  const badKey = ensaio({ AGE_IDENTITY: '/keys/outra.txt' })
  check('chave age errada: falha na restauração e o banco do ensaio é descartado',
    badKey.code !== 0 && /a restauração falhou/.test(badKey.out) && /banco do ensaio descartado/.test(badKey.out), badKey.out)
  const div0 = ensaio({ MIGRATION_FILE: migCopy('div0', `${migText}\nSELECT 1/0;\n`) })
  check('migration que falha no fim: "A migration falhou: nada foi aplicado" (a transação do -1 desfez a coluna)',
    div0.code !== 0 && /A migration falhou: nada foi aplicado/.test(div0.out) && !/não atômica/.test(div0.out) && /ERROR:/.test(div0.out), div0.out)
  // Um erro cujo DETAIL traz um valor do banco ("Key (level)=(1) is duplicated"): só a linha ERROR: pode sair
  const detail = ensaio({ MIGRATION_FILE: migCopy('detail', `${migText}CREATE UNIQUE INDEX detail_teste ON public.tags (level);\n`) })
  check('erro da migration com DETAIL: sai só a linha ERROR:, sem DETAIL nem o valor da chave',
    detail.code !== 0 && /ERROR:/.test(detail.out) && /A migration falhou/.test(detail.out) && !/DETAIL|Key \(/.test(detail.out), detail.out)
  ens.push(noteBk, oldBk, badKey, div0, detail)

  // Uma cópia da migration por checagem, e cada uma reprova SÓ a sua (exatamente uma linha REPROVADO)
  const dropCheck = (n) => migText.replace(new RegExp(`,\\n  ADD CONSTRAINT ${n}\\n    CHECK \\([^\\n]*\\)`), '')
  const bad = [
    ['tipo-da-coluna', migText.replace('ADD COLUMN note text,', 'ADD COLUMN note varchar(50),'), /tipo da coluna note/],
    ['sem-check', dropCheck('time_entries_note_length'), /CHECKs pelo nome/],
    ['com-nota', `${migText}ALTER TABLE public.time_entries DISABLE TRIGGER time_entries_set_updated_at;\n` +
      "UPDATE public.time_entries SET note = 'frase inventada' WHERE id = (SELECT id FROM public.time_entries WHERE NOT estimated ORDER BY id LIMIT 1);\n" +
      'ALTER TABLE public.time_entries ENABLE TRIGGER time_entries_set_updated_at;\n', /notas: 1/],
    ['privilegio-backup', `${migText}REVOKE SELECT ON public.time_entries FROM studyflow_backup;\n` +
      'GRANT SELECT (id, task_execution_id, started_at, ended_at, created_at, updated_at, estimated) ON public.time_entries TO studyflow_backup;\n', /privilégio do studyflow_backup/],
    ['leitura-rls-api', `${migText}ALTER POLICY api_todas ON public.time_entries USING (false);\n`, /leitura de note pelo studyflow_api sob RLS/],
    ['gravar-api', `${migText}REVOKE UPDATE ON public.time_entries FROM studyflow_api;\n`, /privilégio do studyflow_api para gravar/],
    ['politica-some', `${migText}DROP POLICY backup_leitura ON public.tasks;\n`, /RLS e políticas depois da migration: 17 17 33/],
    ['contagem', `${migText}DELETE FROM public.exercise_sets;\n`, /contagem de linhas mudou: exercise_sets/],
    ['md5', `${migText}UPDATE public.time_entries SET started_at = started_at - interval '1 second';\n`, /conteúdo \(md5, sem a coluna note\) mudou: time_entries/],
    ['coluna-extra', `${migText}ALTER TABLE public.tags ADD COLUMN extra_teste text;\n`, /conteúdo \(md5, sem a coluna note\) mudou: tags/],
  ]
  for (const [name, sql, label] of bad) {
    const r = ensaio({ MIGRATION_FILE: migCopy(name, sql) })
    ens.push(r)
    check(`cópia "${name}": reprovada, só pela sua checagem`, failsOnly(r, label), r.out)
  }
  const residue = `${readFileSync(join(ROOT, 'tests', 'banco', 'notas-cases.sql'), 'utf8')}\nCOMMIT;\n`
  writeFileSync(join(work, 'mig', 'cases-commit.sql'), residue)
  const rc = ensaio({ MIGRATION_FILE: `/migrations/${MIG}`, CASES_FILE: '/mig/cases-commit.sql' })
  ens.push(rc)
  check('casos de banco com um COMMIT (deixam resíduo): reprovado só pelo resíduo', failsOnly(rc, /deixaram resíduo/), rc.out)
  // Um caso de banco que FALHA (o J espera outra CHECK): "19 de 20", e só essa checagem reprova
  const casesText = readFileSync(join(ROOT, 'tests', 'banco', 'notas-cases.sql'), 'utf8')
  const oneFails = casesText.replace("  'time_entries_note_length');", "  'time_entries_outra');")
  if (oneFails === casesText) throw new Error('cópia dos casos igual à original')
  writeFileSync(join(work, 'mig', 'cases-um-falha.sql'), oneFails)
  const rf = ensaio({ MIGRATION_FILE: `/migrations/${MIG}`, CASES_FILE: '/mig/cases-um-falha.sql' })
  ens.push(rf)
  check('casos de banco com um caso que falha (19 de 20): reprovado só por "casos de banco: 19 de 20"', failsOnly(rf, /casos de banco: 19 de 20/), rf.out)
  check('nenhum banco do ensaio sobrou, mesmo nas reprovações', restauroDbs() === dbs0, `${restauroDbs()} ${dbs0}`)
  }


  // ---- 5. ensaio da 0017 (o perfil novo do ensaio: tabela time_entry_selections), sobre um backup de um banco de ANTES dela,
  // estilo Supabase: os papéis da Data API existem e o padrão de privilégios do dono dá tudo a eles (o REVOKE da migration é o que os tira)
  const MIG17 = '0017_create_time_entry_selections.sql'
  const mig17 = readFileSync(join(ROOT, 'backend', 'migrations', MIG17), 'utf8')
  const inPre17 = (args, opts) => docker(['exec', '-i', C.origem, 'psql', '-U', 'postgres', '-d', 'pre0017', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args], opts)
  const mkPre17 = docker(['exec', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-c', 'CREATE DATABASE pre0017'])
  if (mkPre17.status !== 0) throw new Error(`banco pre0017: ${mkPre17.stderr.slice(0, 200)}`)
  for (const f of readdirSync(join(ROOT, 'backend', 'migrations')).sort().filter((n) => n < '0017')) {
    const r = inPre17(['-1', '-f', `/b/migrations/${f}`])
    if (r.status !== 0) throw new Error(`pre0017, migração ${f}: ${r.stderr.slice(0, 200)}`)
  }
  const seedPre17 = inPre17(['-f', '/b/seeds/dev_seed.sql'])
  if (seedPre17.status !== 0) throw new Error(`pre0017, seed: ${seedPre17.stderr.slice(0, 200)}`)
  const supa = inPre17(['-c', `DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF; END LOOP; END $$;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;`])
  if (supa.status !== 0) throw new Error(`pre0017, papéis do Supabase: ${supa.stderr.slice(0, 200)}`)
  const tabelaAntes = inPre17(['-c', "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'time_entry_selections'"]).stdout.trim()
  const notaAntes = inPre17(['-c', "SELECT count(*) FROM information_schema.columns WHERE table_name = 'time_entries' AND column_name = 'note'"]).stdout.trim()
  check('banco de antes da 0017: com a coluna note, sem a tabela time_entry_selections, e o seed (a parte da 0017 pulada) aplicado',
    tabelaAntes === '0' && notaAntes === '1', `${tabelaAntes} ${notaAntes}`)
  const bkPre17 = runBackup({ BACKUP_DATABASE_URL: backupUrl('studyflow_backup', pwBackup, 'pre0017'), OUT: '/bk3' })
  check('backup do banco de antes da 0017: saída 0 e "OK: 17 tabelas"', bkPre17.code === 0 && /OK: 17 tabelas, \d+ linhas/.test(bkPre17.out), bkPre17.out)
  const pre17 = readdirSync(join(work, 'bk3')).find((f) => f.endsWith('.dump.age')) ?? ''
  ens.push(bkPre17)

  const ensaio17 = (over = {}, opsDir = OPS) => ensaio({ BACKUP_FILE: `/bk3/${pre17}`, MIGRATION_FILE: `/migrations/${MIG17}`, ...over }, opsDir)
  const migCopy17 = (name, sql) => {
    if (sql === mig17) throw new Error(`cópia ${name} igual à original`)
    writeFileSync(join(work, 'mig', `${name}.sql`), sql)
    return `/mig/${name}.sql`
  }
  // Reprova pelas checagens esperadas (todas as linhas REPROVADO citadas) e por nenhuma fora delas
  const failsBy = (r, ...labels) => {
    const lines = r.out.split('\n').filter((l) => l.startsWith('REPROVADO:'))
    return r.code !== 0 && lines.length > 0 && labels.every((l) => lines.some((x) => l.test(x))) && lines.every((x) => labels.some((l) => l.test(x)))
  }

  if (!SO18 && !SO19) {
  const dbs1 = restauroDbs()
  const happy17 = ensaio17({ CASES_FILE: '/cases/sessao-selecoes-cases.sql' })
  ens.push(happy17)
  check('ensaio com a 0017 real e os casos: saída 0 e "OK: ensaio da migração: 17 tabelas ... tabela nova vazia ... 18 18 36"',
    happy17.code === 0 && /OK: ensaio da migração: 17 tabelas, \d+ linhas, contagem e md5 iguais antes e depois, tabela nova vazia, RLS e políticas = 18 18 36/.test(happy17.out) && happy17.out.includes(`backup: ${pre17}`), happy17.out)
  check('ensaio da 0017: os casos de banco deram "54 de 54" (falharam: 0) e a saída deles não traz FALHOU, OK nem DETAIL',
    /casos de banco: 54 de 54 \(falharam: 0\)/.test(happy17.out) && !/^(OK  |FALHOU|DETAIL)/m.test(happy17.out), happy17.out)
  check('ensaio da 0017: o texto do seed (Vestibular) e as senhas não aparecem na saída', !/Vestibular/.test(happy17.out) && !leaks(happy17.out), 'vazou')

  // Recusas do começo e falhas que não são "checagens"
  const jaTem = ensaio17({ BACKUP_FILE: `/bk2/${withNote}` })
  check('0017 sobre backup que já tem a tabela: recusa', jaTem.code !== 0 && /já tem a tabela time_entry_selections/.test(jaTem.out), jaTem.out)
  const antiga = ensaio17({ BACKUP_FILE: `/bk/${pre}` })
  check('0017 sobre backup de antes da 0016 (sem a coluna note): recusa', antiga.code !== 0 && /anterior à 0016/.test(antiga.out), antiga.out)
  const semPerfil = ensaio17({ MIGRATION_FILE: migCopy17('0099_sem_perfil', `${mig17}\nSELECT 1;\n`) })
  check('migration sem perfil (0099): recusa, dizendo que só há 0016, 0017, 0018 e 0019', semPerfil.code !== 0 && /sem perfil de checagem/.test(semPerfil.out) && /0016, 0017, 0018 e 0019/.test(semPerfil.out), semPerfil.out)
  const div17 = ensaio17({ MIGRATION_FILE: migCopy17('0017_div0', `${mig17}\nSELECT 1/0;\n`) })
  check('0017 que falha no fim: "A migration falhou: nada foi aplicado" (a tabela e a unicidade desfeitas)',
    div17.code !== 0 && /A migration falhou: nada foi aplicado/.test(div17.out) && !/não atômica/.test(div17.out) && /ERROR:/.test(div17.out), div17.out)
  ens.push(jaTem, antiga, semPerfil, div17)

  // Uma cópia da 0017 por checagem; cada uma reprova só pelas SUAS linhas
  const ENTRY = '  CONSTRAINT time_entry_selections_entry FOREIGN KEY (time_entry_id, task_execution_id, entry_estimated)\n    REFERENCES time_entries (id, task_execution_id, estimated) ON DELETE RESTRICT,\n'
  const OPT = '  CONSTRAINT time_entry_selections_option_in_selection FOREIGN KEY (option_id, selection_id)\n    REFERENCES selection_options (id, selection_id) ON DELETE RESTRICT,\n'
  const swap17 = (a, b) => { if (mig17.split(a).length !== 2) throw new Error(`âncora da 0017 não achada uma vez: ${a.slice(0, 60)}`); return mig17.replace(a, () => b) }
  const bad17 = [
    ['sem-fk', swap17(OPT, ''), [/constraints de time_entry_selections/]],
    ['cascade', swap17(ENTRY, ENTRY.replace('ON DELETE RESTRICT', 'ON DELETE CASCADE')), [/constraints de time_entry_selections/]],
    ['sem-indice-unico', swap17('CREATE UNIQUE INDEX time_entry_selections_one_per_single\n  ON time_entry_selections (time_entry_id, selection_id) WHERE NOT selection_multiple;\n', ''),
      [/índices de time_entry_selections/, /índice da escolha única por sessão/]],
    ['unicidade-errada', swap17('UNIQUE (id, task_execution_id, estimated)', 'UNIQUE (id, estimated, task_execution_id)'), [/unicidade em time_entries/]],
    ['sem-rls', swap17('ALTER TABLE time_entry_selections ENABLE ROW LEVEL SECURITY;\n', ''),
      [/RLS e políticas de time_entry_selections/, /RLS e políticas depois da migration: 18 17 36/]],
    ['sem-politica-backup', swap17('CREATE POLICY backup_leitura ON time_entry_selections FOR SELECT TO studyflow_backup USING (true);\n', ''),
      [/políticas de time_entry_selections/, /RLS e políticas depois da migration: 18 18 35/]],
    ['check-na-api', swap17('CREATE POLICY api_todas ON time_entry_selections FOR ALL TO studyflow_api USING (true) WITH CHECK (true);', 'CREATE POLICY api_todas ON time_entry_selections FOR ALL TO studyflow_api USING (true) WITH CHECK (false);'),
      [/políticas de time_entry_selections/, /sonda de escrita do studyflow_api/]],
    ['backup-escreve', `${mig17}GRANT INSERT ON time_entry_selections TO studyflow_backup;\n`, [/privilégios de time_entry_selections/, /sonda de escrita do studyflow_backup/]],
    ['publico-le', `${mig17}GRANT SELECT ON time_entry_selections TO PUBLIC;\n`, [/dá privilégio a outro papel/]],
    ['sem-revoke', swap17("EXECUTE format('REVOKE ALL ON time_entry_selections FROM %I', r);", 'NULL;'), [/dá privilégio a outro papel/]],
    ['api-sem-leitura', `${mig17}REVOKE SELECT ON time_entry_selections FROM studyflow_api;\n`,
      [/privilégios de time_entry_selections/, /leitura de time_entry_selections pelo studyflow_api/]],
    ['backup-sem-leitura', `${mig17}REVOKE SELECT ON time_entry_selections FROM studyflow_backup;\n`,
      [/privilégios de time_entry_selections/, /leitura de time_entry_selections pelo studyflow_backup/]],
    ['coluna-extra', `${mig17}ALTER TABLE time_entry_selections ADD COLUMN extra_teste int;\n`, [/colunas de time_entry_selections/]],
    ['linha-nascida', `${mig17}INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, selection_multiple, selection_global)\n` +
      "SELECT te.id, te.task_execution_id, s.id, o.id, s.multiple, s.is_global FROM (SELECT id, task_execution_id FROM time_entries WHERE NOT estimated ORDER BY id LIMIT 1) te, selection_options o JOIN selections s ON s.id = o.selection_id WHERE s.tag_id IS NULL ORDER BY o.id LIMIT 1;\n",
      [/nasce com 1 linhas/, /leitura de time_entry_selections pelo studyflow_api/, /leitura de time_entry_selections pelo studyflow_backup/]],
    ['contagem', `${mig17}DELETE FROM public.exercise_sets;\n`, [/contagem de linhas mudou: exercise_sets/]],
    ['md5', `${mig17}UPDATE public.time_entries SET started_at = started_at - interval '1 second';\n`, [/conteúdo \(md5\) mudou: time_entries/]],
    ['nota-mexida', `${mig17}ALTER TABLE public.time_entries DISABLE TRIGGER time_entries_set_updated_at;\n` +
      "UPDATE public.time_entries SET note = 'frase inventada' WHERE id = (SELECT id FROM public.time_entries WHERE NOT estimated ORDER BY id LIMIT 1);\n" +
      'ALTER TABLE public.time_entries ENABLE TRIGGER time_entries_set_updated_at;\n', [/conteúdo \(md5\) mudou: time_entries/]],
  ]
  for (const [name, sql, labels] of bad17) {
    const r = ensaio17({ MIGRATION_FILE: migCopy17(`0017_${name}`, sql) })
    ens.push(r)
    check(`0017, cópia "${name}": reprovada, só pelas checagens dela`, failsBy(r, ...labels), r.out)
  }
  const cases17 = readFileSync(join(ROOT, 'tests', 'banco', 'sessao-selecoes-cases.sql'), 'utf8')
  writeFileSync(join(work, 'mig', 'cases17-commit.sql'), `${cases17}\nCOMMIT;\n`)
  const rc17 = ensaio17({ CASES_FILE: '/mig/cases17-commit.sql' })
  ens.push(rc17)
  check('0017: casos de banco com um COMMIT (deixam resíduo): reprovado só pelo resíduo', failsOnly(rc17, /deixaram resíduo/), rc17.out)
  const um17 = cases17.replace("ARRAY['time_entry_selections_one_per_single']);\nSELECT pg_temp.recusa('C2.", "ARRAY['time_entry_selections_outra']);\nSELECT pg_temp.recusa('C2.")
  if (um17 === cases17) throw new Error('cópia dos casos da 0017 igual à original')
  writeFileSync(join(work, 'mig', 'cases17-um-falha.sql'), um17)
  const rf17 = ensaio17({ CASES_FILE: '/mig/cases17-um-falha.sql' })
  ens.push(rf17)
  check('0017: casos de banco com um caso que falha (53 de 54): reprovado só por "casos de banco: 53 de 54"', failsOnly(rf17, /casos de banco: 53 de 54/), rf17.out)
  check('0017: nenhum banco do ensaio sobrou, mesmo nas reprovações', restauroDbs() === dbs1, `${restauroDbs()} ${dbs1}`)
  }

  // ---- 6. ensaio da 0018 (activity_events, só inserção), sobre um backup de um banco de ANTES dela, estilo Supabase: os papéis da
  // Data API existem e o padrão de privilégios do dono dá tudo a eles, em tabelas E sequências (o REVOKE da migration é o que os tira).
  // O padrão da 0015 (o dono dá à API alterar e apagar em toda tabela nova) também está lá: o REVOKE da 0018 é o que o desfaz
  const MIG18 = '0018_create_activity_events.sql'
  const mig18 = readFileSync(join(ROOT, 'backend', 'migrations', MIG18), 'utf8')
  const inPre18 = (args, opts) => docker(['exec', '-i', C.origem, 'psql', '-U', 'postgres', '-d', 'pre0018', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args], opts)
  const mkPre18 = docker(['exec', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-c', 'CREATE DATABASE pre0018'])
  if (mkPre18.status !== 0) throw new Error(`banco pre0018: ${mkPre18.stderr.slice(0, 200)}`)
  for (const f of readdirSync(join(ROOT, 'backend', 'migrations')).sort().filter((n) => n < '0018')) {
    const r = inPre18(['-1', '-f', `/b/migrations/${f}`])
    if (r.status !== 0) throw new Error(`pre0018, migração ${f}: ${r.stderr.slice(0, 200)}`)
  }
  const seedPre18 = inPre18(['-f', '/b/seeds/dev_seed.sql'])
  if (seedPre18.status !== 0) throw new Error(`pre0018, seed: ${seedPre18.stderr.slice(0, 200)}`)
  const supa18 = inPre18(['-c', `DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF; END LOOP; END $$;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;`])
  if (supa18.status !== 0) throw new Error(`pre0018, papéis do Supabase: ${supa18.stderr.slice(0, 200)}`)
  const eventosAntes = inPre18(['-c', "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('activity_events', 'time_entry_selections')"]).stdout.trim()
  const padrao = inPre18(['-c', "SELECT count(*) FROM pg_default_acl WHERE defaclobjtype = 'r' AND array_to_string(defaclacl, ',') ~ 'studyflow_api=arwd'"]).stdout.trim()
  check('banco de antes da 0018: com time_entry_selections, sem activity_events, e o padrão da 0015 (a API com arwd em tabela nova)',
    eventosAntes === '1' && padrao === '1', `${eventosAntes} ${padrao}`)
  const bkPre18 = runBackup({ BACKUP_DATABASE_URL: backupUrl('studyflow_backup', pwBackup, 'pre0018'), OUT: '/bk4' })
  check('backup do banco de antes da 0018: saída 0 e "OK: 18 tabelas"', bkPre18.code === 0 && /OK: 18 tabelas, \d+ linhas/.test(bkPre18.out), bkPre18.out)
  const pre18 = readdirSync(join(work, 'bk4')).find((f) => f.endsWith('.dump.age')) ?? ''
  ens.push(bkPre18)

  const ensaio18 = (over = {}, opsDir = OPS) => ensaio({ BACKUP_FILE: `/bk4/${pre18}`, MIGRATION_FILE: `/migrations/${MIG18}`, ...over }, opsDir)
  if (!SO19) {
  const dbs2 = restauroDbs()
  // Os casos da ÉPOCA da 0018 (cópia congelada): o arquivo vivo já traz as regras da 0019
  const happy18 = ensaio18({ CASES_FILE: '/cases/epocas/atividade-cases-0018.sql' })
  ens.push(happy18)
  check('ensaio com a 0018 real e os casos: saída 0 e "OK: ensaio da migração: 18 tabelas ... tabela nova vazia ... 19 19 39"',
    happy18.code === 0 && /OK: ensaio da migração: 18 tabelas, \d+ linhas, contagem e md5 iguais antes e depois, tabela nova vazia, RLS e políticas = 19 19 39/.test(happy18.out) && happy18.out.includes(`backup: ${pre18}`), happy18.out)
  check('ensaio da 0018: os casos de banco deram "61 de 61" (falharam: 0) e a saída deles não traz FALHOU, OK nem DETAIL',
    /casos de banco: 61 de 61 \(falharam: 0\)/.test(happy18.out) && !/^(OK  |FALHOU|DETAIL)/m.test(happy18.out), happy18.out)
  check('ensaio da 0018: o texto do seed (Vestibular) e as senhas não aparecem na saída', !/Vestibular/.test(happy18.out) && !leaks(happy18.out), 'vazou')

  const jaTem18 = ensaio18({ BACKUP_FILE: `/bk2/${withNote}` })
  check('0018 sobre backup que já tem a tabela: recusa', jaTem18.code !== 0 && /já tem a tabela activity_events/.test(jaTem18.out), jaTem18.out)
  const antiga18 = ensaio18({ BACKUP_FILE: `/bk3/${pre17}` })
  check('0018 sobre backup de antes da 0017 (sem time_entry_selections): recusa', antiga18.code !== 0 && /anterior à 0017/.test(antiga18.out), antiga18.out)
  const div18 = ensaio18({ MIGRATION_FILE: migCopy17('0018_div0', `${mig18}\nSELECT 1/0;\n`) })
  check('0018 que falha no fim: "A migration falhou: nada foi aplicado" (a tabela e as funções desfeitas)',
    div18.code !== 0 && /A migration falhou: nada foi aplicado/.test(div18.out) && !/não atômica/.test(div18.out) && /ERROR:/.test(div18.out), div18.out)
  ens.push(jaTem18, antiga18, div18)

  // Uma cópia da 0018 por mutação que o ensaio tem que pegar; cada uma reprova só pelas SUAS linhas
  const swap18 = (a, b) => { if (mig18.split(a).length !== 2) throw new Error(`âncora da 0018 não achada uma vez: ${a.slice(0, 60)}`); return mig18.replace(a, () => b) }
  const bad18 = [
    ['sem-revoke-padrao', swap18('REVOKE ALL ON activity_events FROM studyflow_api, studyflow_backup;\n', ''),
      [/privilégios de activity_events \(/, /sonda de UPDATE do studyflow_api/, /sonda de DELETE do studyflow_api/]],
    ['sem-trigger', swap18('CREATE TRIGGER activity_events_insert_only BEFORE UPDATE OR DELETE ON activity_events\n  FOR EACH ROW EXECUTE FUNCTION activity_events_insert_only();\n', ''),
      [/triggers de activity_events/, /sonda do dono \(UPDATE\)/, /sonda do dono \(DELETE\)/]],
    ['sem-rls', swap18('ALTER TABLE activity_events ENABLE ROW LEVEL SECURITY;\n', ''),
      [/RLS e políticas de activity_events/, /RLS e políticas depois da migration: 19 18 39/]],
    ['sem-select-sequencia', swap18('GRANT SELECT ON SEQUENCE activity_events_id_seq TO studyflow_backup;\n', ''),
      [/privilégios da sequência de activity_events/, /sonda de leitura da sequência pelo studyflow_backup/]],
    ['sem-revoke-supabase', swap18("      EXECUTE format('REVOKE ALL ON activity_events FROM %I', r);\n      EXECUTE format('REVOKE ALL ON SEQUENCE activity_events_id_seq FROM %I', r);\n", '      NULL;\n'),
      [/dá privilégio a outro papel/]],
  ]
  for (const [name, sql, labels] of bad18) {
    const r = ensaio18({ MIGRATION_FILE: migCopy17(`0018_${name}`, sql) })
    ens.push(r)
    check(`0018, cópia "${name}": reprovada, só pelas checagens dela`, failsBy(r, ...labels), r.out)
  }
  check('0018: nenhum banco do ensaio sobrou, mesmo nas reprovações', restauroDbs() === dbs2, `${restauroDbs()} ${dbs2}`)
  }

  // A sequência sobrevive ao backup: eventos na origem (que já tem a 0018), backup pelo papel de backup (que lê a sequência),
  // restauração, e o restaurado continua do mesmo ponto
  const ev = psqlOrigem(`INSERT INTO activity_events (action, entity, entity_id, after)
    SELECT 'tarefa.criada', 'tarefa', gen_random_uuid(), '{"title": "inventada"}' FROM generate_series(1, 3);
    SELECT last_value || ' ' || is_called FROM activity_events_id_seq;`)
  const seqOrigem = ev.stdout.trim().split('\n').at(-1)
  const bkEv = runBackup({ OUT: '/bk5' })
  check('backup da origem com eventos e a sequência: saída 0, "OK: 19 tabelas" e 19 / 19 / 39',
    bkEv.code === 0 && /OK: 19 tabelas, \d+ linhas/.test(bkEv.out) && /= 19 19 39/.test(bkEv.out), bkEv.out)
  const evFile = readdirSync(join(work, 'bk5')).find((f) => f.endsWith('.dump.age')) ?? ''
  const evRestored = inRunner('bash /ops/restaurar.sh', { BACKUP_FILE: `/bk5/${evFile}`, AGE_IDENTITY: '/keys/chave.txt', RESTORE_URL: SEM_SUPABASE })
  const evDb = evRestored.out.match(/studyflow_restauro_\d{8}_\d{6}/)?.[0] ?? ''
  const inEv = (sql) => docker(['exec', '-i', C.semSupabase, 'psql', '-U', 'postgres', '-d', evDb, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { input: sql })
  const seqRest = evDb ? inEv('SELECT last_value || \' \' || is_called FROM activity_events_id_seq;').stdout.trim() : ''
  const next = evDb ? inEv(`INSERT INTO activity_events (action, entity, entity_id, after) VALUES ('tarefa.criada', 'tarefa', gen_random_uuid(), '{"title": "x"}') RETURNING id;`).stdout.trim() : ''
  check('restaurado: a sequência no mesmo ponto da origem e o próximo evento continua dela (sem repetir id)',
    evRestored.code === 0 && /^\d+ true$/.test(seqOrigem) && seqRest === seqOrigem && Number(next) === Number(seqOrigem.split(' ')[0]) + 1,
    `origem ${seqOrigem}, restaurado ${seqRest}, próximo ${next}; ${evRestored.out.slice(-300)}`)
  ens.push(bkEv, evRestored)

  // ---- 7. ensaio da 0019 (acesso na Atividade: só as CHECKs de activity_events), sobre um backup de um banco de ANTES dela, com
  // eventos inventados na tabela (a migração não escreve: contagem e md5 de activity_events iguais), estilo Supabase. Casos de época:
  // o arquivo vivo (o da 0019)
  const MIG19 = '0019_extend_activity_for_access.sql'
  const mig19 = readFileSync(join(ROOT, 'backend', 'migrations', MIG19), 'utf8')
  const inPre19 = (args, opts) => docker(['exec', '-i', C.origem, 'psql', '-U', 'postgres', '-d', 'pre0019', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args], opts)
  const mkPre19 = docker(['exec', C.origem, 'psql', '-U', 'postgres', '-X', '-q', '-c', 'CREATE DATABASE pre0019'])
  if (mkPre19.status !== 0) throw new Error(`banco pre0019: ${mkPre19.stderr.slice(0, 200)}`)
  for (const f of readdirSync(join(ROOT, 'backend', 'migrations')).sort().filter((n) => n < '0019')) {
    const r = inPre19(['-1', '-f', `/b/migrations/${f}`])
    if (r.status !== 0) throw new Error(`pre0019, migração ${f}: ${r.stderr.slice(0, 200)}`)
  }
  const seedPre19 = inPre19(['-f', '/b/seeds/dev_seed.sql'])
  if (seedPre19.status !== 0) throw new Error(`pre0019, seed: ${seedPre19.stderr.slice(0, 200)}`)
  const supa19 = inPre19(['-c', `DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF; END LOOP; END $$;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;`])
  if (supa19.status !== 0) throw new Error(`pre0019, papéis do Supabase: ${supa19.stderr.slice(0, 200)}`)
  const evPre19 = inPre19(['-c', `INSERT INTO activity_events (action, entity, entity_id, after)
    SELECT 'tarefa.criada', 'tarefa', gen_random_uuid(), '{"title": "inventada"}' FROM generate_series(1, 4);`])
  if (evPre19.status !== 0) throw new Error(`pre0019, eventos: ${evPre19.stderr.slice(0, 200)}`)
  const estadoPre19 = inPre19(['-c', "SELECT (SELECT count(*) FROM activity_events) || ' ' || (SELECT count(*) FROM pg_constraint WHERE conname = 'activity_events_access_id')"]).stdout.trim()
  check('banco de antes da 0019: com activity_events e 4 eventos, sem a regra do UUID nulo', estadoPre19 === '4 0', estadoPre19)
  const bkPre19 = runBackup({ BACKUP_DATABASE_URL: backupUrl('studyflow_backup', pwBackup, 'pre0019'), OUT: '/bk6' })
  check('backup do banco de antes da 0019: saída 0 e "OK: 19 tabelas"', bkPre19.code === 0 && /OK: 19 tabelas, \d+ linhas/.test(bkPre19.out), bkPre19.out)
  const pre19 = readdirSync(join(work, 'bk6')).find((f) => f.endsWith('.dump.age')) ?? ''
  ens.push(bkPre19)

  const ensaio19 = (over = {}, opsDir = OPS) => ensaio({ BACKUP_FILE: `/bk6/${pre19}`, MIGRATION_FILE: `/migrations/${MIG19}`, ...over }, opsDir)
  const dbs3 = restauroDbs()
  const happy19 = ensaio19({ CASES_FILE: '/cases/atividade-cases.sql' })
  ens.push(happy19)
  check('ensaio com a 0019 real e os casos: saída 0 e "OK: ensaio da migração: 19 tabelas ... nenhuma tabela nova ... 19 19 39"',
    happy19.code === 0 && /OK: ensaio da migração: 19 tabelas, \d+ linhas, contagem e md5 iguais antes e depois, nenhuma tabela nova, RLS e políticas = 19 19 39/.test(happy19.out) && happy19.out.includes(`backup: ${pre19}`), happy19.out)
  check('ensaio da 0019: os casos de banco (arquivo vivo) deram "71 de 71" (falharam: 0) e a saída deles não traz FALHOU, OK nem DETAIL',
    /casos de banco: 71 de 71 \(falharam: 0\)/.test(happy19.out) && !/^(OK  |FALHOU|DETAIL)/m.test(happy19.out), happy19.out)
  check('ensaio da 0019: o texto do seed (Vestibular) e as senhas não aparecem na saída', !/Vestibular/.test(happy19.out) && !leaks(happy19.out), 'vazou')

  const jaTem19 = ensaio19({ BACKUP_FILE: `/bk2/${withNote}` })
  check('0019 sobre backup que já tem a regra: recusa', jaTem19.code !== 0 && /já tem a regra activity_events_access_id/.test(jaTem19.out), jaTem19.out)
  const antiga19 = ensaio19({ BACKUP_FILE: `/bk4/${pre18}` })
  check('0019 sobre backup de antes da 0018 (sem activity_events): recusa', antiga19.code !== 0 && /anterior à 0018/.test(antiga19.out), antiga19.out)
  const div19 = ensaio19({ MIGRATION_FILE: migCopy17('0019_div0', `${mig19}\nSELECT 1/0;\n`) })
  check('0019 que falha no fim: "A migration falhou: nada foi aplicado" (as listas e a regra desfeitas)',
    div19.code !== 0 && /A migration falhou: nada foi aplicado/.test(div19.out) && !/não atômica/.test(div19.out) && /ERROR:/.test(div19.out), div19.out)
  ens.push(jaTem19, antiga19, div19)

  // Uma cópia da 0019 por mutação; cada uma reprova só pelas SUAS linhas, no perfil e nos casos de banco (que rodam junto)
  const swap19 = (a, b) => { if (mig19.split(a).length !== 2) throw new Error(`âncora da 0019 não achada uma vez: ${a.slice(0, 60)}`); return mig19.replace(a, () => b) }
  const RULE = "  ADD CONSTRAINT activity_events_access_id CHECK (\n    (entity = 'acesso') = (entity_id = '00000000-0000-0000-0000-000000000000'::uuid));\n"
  const cases = /casos de banco: \d+ de 71/
  const bad19 = [
    ['sem-entidade', swap19("'registro', 'sessao', 'acesso')),", "'registro', 'sessao')),"),
      [/entidades de activity_events/, /sonda: a API insere acesso.aberto/, cases]],
    ['sem-acoes', swap19(",\n    'acesso.aberto', 'acesso.encerrado', 'acesso.recusado')),", ')),'),
      [/lista de ações de activity_events: 50/, /ações de acesso/, /sonda: a API insere acesso.aberto/, cases]],
    ['sem-regra', swap19(`,\n  -- Nos dois sentidos: acesso usa o UUID nulo, e o UUID nulo é só do acesso\n${RULE}`, ';\n'),
      [/constraints de activity_events/, /regra do UUID nulo/, /sonda: acesso com outro id/, /sonda: tarefa com o UUID nulo/, cases]],
    ['regra-num-sentido', swap19(RULE, "  ADD CONSTRAINT activity_events_access_id CHECK (\n    entity <> 'acesso' OR entity_id = '00000000-0000-0000-0000-000000000000'::uuid);\n"),
      [/regra do UUID nulo/, /sonda: tarefa com o UUID nulo/, cases]],
    ['escreve', `${mig19}INSERT INTO activity_events (action, entity, entity_id, after) VALUES ('acesso.aberto', 'acesso', '00000000-0000-0000-0000-000000000000', '{"x": 1}');\n`,
      [/contagem de linhas mudou: activity_events/]],
  ]
  for (const [name, sql, labels] of bad19) {
    const r = ensaio19({ MIGRATION_FILE: migCopy17(`0019_${name}`, sql), CASES_FILE: '/cases/atividade-cases.sql' })
    ens.push(r)
    check(`0019, cópia "${name}": reprovada, só pelas checagens dela`, failsBy(r, ...labels), r.out)
  }
  check('0019: nenhum banco do ensaio sobrou, mesmo nas reprovações', restauroDbs() === dbs3, `${restauroDbs()} ${dbs3}`)

  const all = [keys, ...olds, ...ens].map((r) => r.out).join('\n')
  check('nenhuma saída mostra a senha nem a URL', !leaks(all), 'vazou')
} catch (err) {
  check(`ferramenta sem erro inesperado: ${err.message}`, false)
} finally {
  cleanup()
  rmSync(work, { recursive: true, force: true })
  const left = Object.values(C).filter((n) => docker(['ps', '-aq', '--filter', `name=^${n}$`]).stdout.trim())
  check('contêineres, rede, imagem e pasta temporária apagados',
    left.length === 0 && !existsSync(work) && docker(['image', 'inspect', RUNNER]).status !== 0, left.join(','))
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
}
