import pg from 'pg';
import type {PoolClient} from 'pg';
export const pool=new pg.Pool({host:process.env.DB_HOST||'db',port:Number(process.env.DB_PORT||5432),database:process.env.DB_NAME||'quiznest',user:process.env.DB_USER,password:process.env.DB_PASSWORD,max:Number(process.env.DB_POOL_MAX||10),options:'-c search_path=quiznest,public',ssl:process.env.DB_SSL_MODE==='verify-full'?{rejectUnauthorized:true,...(process.env.DB_CA_CERT?{ca:process.env.DB_CA_CERT}:{})}:false});
export async function transaction<T>(fn:(client:PoolClient)=>Promise<T>):Promise<T>{const client=await pool.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
