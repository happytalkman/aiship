import { randomBytes, scryptSync } from "node:crypto";

export const derive = (password: string, salt: string) =>
  scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 });
export function newCredential(password: string) {
  const salt = randomBytes(16).toString("hex");
  return { salt, verifier: derive(password, salt).toString("hex") };
}
