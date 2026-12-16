// The workspace mock, from source, as the test copy runs it (MockProcess with workspaceMock()).
import { runMockChild } from "../src/dev/mock-child.ts";

await runMockChild(() => import("../../mock/src/mock.ts"));
