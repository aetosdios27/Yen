import { it } from "vitest";
import { VerifyClient } from "../../components/verify/verify-client";
import { expectNoA11yViolations } from "../../test/a11y";

const query = { recordId: "", fundId: "" };

it("has no axe violations on the verify page in English", async () => {
  await expectNoA11yViolations(<VerifyClient query={query} />);
});

it("has no axe violations on the verify page in Hindi", async () => {
  await expectNoA11yViolations(<VerifyClient query={query} />, "hi");
});
