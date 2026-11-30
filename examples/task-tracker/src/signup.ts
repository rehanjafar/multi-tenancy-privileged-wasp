import { defineUserSignupFields } from "wasp/auth/providers/types";
import { z } from "zod";
export const signupFields = defineUserSignupFields({
  email: (data) => z.object({ email: z.email() }).parse(data).email,
});
