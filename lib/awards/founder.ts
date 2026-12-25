// Founder's Award：条件是自由文字，由 Captain / 军官 / Superadmin 在网页上增删（和其他奖项共用同一个「Edit requirements」），
// 每位成员是否达标由军官逐项勾选，全部勾完才能颁发。纯函数，客户端和服务器共用。

export const isFoundersAward = (name: string) => /^founder(?:'s|s)?\s+award$/i.test(name.normalize('NFC').replace(/[’‘]/g, "'").trim());

/** 这个奖项的条件由军官逐项勾选：官方勾选制奖项，或 Founder's Award */
export const ticksRequirements = (a: { name: string; kind: string; officerVerified: boolean }) => a.officerVerified || (a.kind === 'specialised' && isFoundersAward(a.name));
