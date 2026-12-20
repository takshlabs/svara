export async function digest(value) {
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

const trialDuration = 7 * 24 * 60 * 60 * 1000;
const isCode = (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value);

export async function authorize(db,code,device,now){
 if (![code, device].every(isCode)) return { status: 'invalid' };
 const [codeId, deviceId] = await Promise.all([digest(code), digest(device)]);
 const row=await db.prepare(`UPDATE invites SET device=COALESCE(device,?1), started=COALESCE(started,?2)
 WHERE id=?3 AND revoked=0 AND (device IS NULL OR device=?1)
 AND (started IS NULL OR started > ?4) RETURNING started`).bind(deviceId, now, codeId, now - trialDuration).first();
 if (row) return { expires: row.started + trialDuration };

 const invite = await db.prepare('SELECT device, started, revoked FROM invites WHERE id=?1').bind(codeId).first();
 if (!invite) return { status: 'invalid' };
 if (invite.revoked) return { status: 'revoked' };
 if (invite.device && invite.device !== deviceId) return { status: 'used' };
 if (invite.started !== null && invite.started <= now - trialDuration) return { status: 'expired' };
 return { status: 'invalid' };
}

export async function canDownload(db, code, now) {
 if (!isCode(code)) return false;
 const invite = await db.prepare(`SELECT 1 FROM invites WHERE id=?1 AND revoked=0
 AND (started IS NULL OR started > ?2)`).bind(await digest(code), now - trialDuration).first();
 return Boolean(invite);
}
