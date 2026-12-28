import pg from 'pg'
import { dbConfig } from './dbconfig.js'

// Um único Pool pro app inteiro — não uma conexão por requisição
export const pool = new pg.Pool(dbConfig(process.env))

// Tudo ou nada numa conexão só. Recusar dentro de fn é lançar erro ou devolver antes de escrever (devolver
// grava). Se o ROLLBACK também falha, o erro de fn continua sendo o lançado e a conexão é descartada
export async function withTransaction(fn, db = pool) {
  const client = await db.connect()
  let broken = false
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {
      broken = true
    })
    throw err
  } finally {
    client.release(broken)
  }
}

// Conexão ociosa que cai (o pooler fecha, a rede some): sem ouvinte, o 'error' do pool derrubaria o
// processo. O pool já descarta a conexão quebrada e a próxima consulta abre outra
pool.on('error', (err) => console.error(poolErrorLine(err)))

// Uma linha curta: código, classe e hora. Nunca o erro inteiro nem o client (tem a senha); a mensagem
// só quando vem do próprio Postgres (a de socket pode trazer o endereço do banco)
export function poolErrorLine(err, now = new Date()) {
  const fromServer = err instanceof pg.DatabaseError
  const code = typeof err?.code === 'string' ? err.code : 'sem código'
  const kind = fromServer
    ? 'DatabaseError'
    : err instanceof Error
      ? err.name
      : 'Error'
  const text = fromServer ? ` (${err.message})` : ''
  return `[banco] conexão ociosa perdida: ${code} ${kind}${text} ${now.toISOString()}`
}
