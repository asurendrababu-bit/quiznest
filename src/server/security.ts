import {randomBytes,scrypt as scryptCb,timingSafeEqual,createHmac} from 'node:crypto';
import {promisify} from 'node:util';
import {demand} from './domain.js';
const scrypt=promisify(scryptCb);
export async function hashPassword(password:string){demand(typeof password==='string'&&password.length>=10&&password.length<=128,'Password must be 10–128 characters.');const salt=randomBytes(16).toString('hex');const key=await scrypt(password,salt,64) as Buffer;return `scrypt:${salt}:${key.toString('hex')}`;}
export async function verifyPassword(password:unknown,stored:string){if(typeof password!=='string'||password.length>128)return false;const [,salt,hex]=stored.split(':');const actual=await scrypt(password,salt,64) as Buffer;const expected=Buffer.from(hex,'hex');return expected.length===actual.length&&timingSafeEqual(expected,actual);}
export function sessionHash(token:string){return createHmac('sha256',process.env.SESSION_SECRET!).update(token).digest('hex');}
export function secret(){return randomBytes(32).toString('hex');}
