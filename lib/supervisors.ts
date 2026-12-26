import { z } from "zod";

export const username = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9._-]{3,40}$/);
const text = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const profile = z.object({ display_name: text, affiliation: text });
const password = z
  .string()
  .min(12)
  .max(128)
  .refine((p) => p.trim().length >= 12);
const key = z.object({
  id: z.number().int().positive(),
  revision: z.number().int().positive(),
});
const level = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export const accountAction = z.discriminatedUnion("action", [
  profile.extend({ action: z.literal("owner") }).strict(),
  profile
    .extend({ action: z.literal("create"), username, password, level })
    .strict(),
  key.extend({ action: z.literal("edit"), ...profile.shape, level }).strict(),
  key.extend({ action: z.literal("reset"), password }).strict(),
  key.extend({ action: z.literal("enable"), enabled: z.boolean() }).strict(),
]);

export type Supervisor = {
  id: number;
  username: string;
  display_name: string;
  affiliation: string;
  level: 1 | 2 | 3;
  enabled: number;
  temporary: number;
  revision: number;
};
export type Operator = {
  username: string;
  salt: string;
  expires: number;
  supervisor_id: number | null;
  level: 1 | 2 | 3 | null;
  display_name: string | null;
  affiliation: string | null;
  temporary: number;
};
export const sessionActor = `
 WITH valid AS (SELECT * FROM admin_sessions WHERE digest=? AND expires>?)
 SELECT a.username,a.salt,s.expires,NULL AS supervisor_id,NULL AS level,
 a.display_name,a.affiliation,0 AS temporary
 FROM valid s JOIN portal_admin a ON s.supervisor_id IS NULL AND s.salt=a.salt
 UNION ALL
 SELECT f.username,f.salt,s.expires,f.id,f.level,f.display_name,f.affiliation,f.temporary
 FROM valid s JOIN fleet_supervisor_accounts f ON f.id=s.supervisor_id
 AND f.salt=s.salt AND f.enabled=1
`;

// Password changes and account edits revoke the relevant credentials. Recheck
// them inside the first-writer-wins receipt, including the current assignment.
export const confirmEvents = `
 INSERT OR IGNORE INTO fleet_escalation_ack
 (event_id,confirmed,username,supervisor_level,supervisor_id,display_name,affiliation)
 SELECT j.value,?,a.username,a.level,a.supervisor_id,a.display_name,a.affiliation
 FROM (${sessionActor}) a CROSS JOIN json_each(?) j
 WHERE a.temporary=0 AND a.display_name IS NOT NULL AND a.affiliation IS NOT NULL`;

export const createSupervisor = `
 INSERT OR IGNORE INTO fleet_supervisor_accounts(username,display_name,affiliation,level,salt,verifier)
 SELECT candidate.* FROM (SELECT ? AS login,?,?,?,?,?) candidate WHERE NOT EXISTS
 (SELECT 1 FROM portal_admin WHERE username=candidate.login COLLATE NOCASE)`;
