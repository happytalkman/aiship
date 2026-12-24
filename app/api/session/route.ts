import { access } from "../access";
import { chatGPTSignInPath, chatGPTSignOutPath } from "../../chatgpt-auth";
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await access();
  return Response.json(
    {
      ...session,
      href:
        session.role === "guest"
          ? chatGPTSignInPath("/")
          : chatGPTSignOutPath("/"),
    },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }
  );
}
