import type { Request, Response, NextFunction } from "../types/express.ts";
import type { ServerConfig } from "../types/config.ts";
import { categorizeRestEvent } from "../audit/categories.ts";
import { resolveAuditRetention } from "../audit/retention.ts";

/**
 * Express middleware that logs REST API actions to the audit system.
 * Wraps res.json() to capture the response status after it's sent.
 */
export function auditMiddleware(
  config: ServerConfig,
  source: "rest" | "sdk-rest",
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!config.auditLog || !config.auditLogger) {
      next();
      return;
    }

    const auditLogger = config.auditLogger;
    const auditCategories = config.auditLog.categories;
    const originalJson = res.json.bind(res);

    res.json = (body: unknown) => {
      const result = originalJson(body);

      const routePath = req.route?.path as string | undefined;
      const event = `${req.method} ${req.baseUrl}${routePath ?? req.path}`;
      const category = categorizeRestEvent(
        req.method,
        req.baseUrl + req.path,
        config.extensions?.auditCategory,
      );

      if (category && auditCategories.includes(category)) {
        const userId = req.user;
        if (userId != null && userId !== "") {
          void resolveAuditRetention(config.stores, userId)
            .then((planInfo) => {
              if (!planInfo.shouldLog) return;
              auditLogger.log(
                {
                  actorId: userId,
                  actorIp: req.ip,
                  orgId: planInfo.orgId,
                  source,
                  event,
                  category,
                  success: res.statusCode < 400,
                  errorType:
                    res.statusCode >= 400
                      ? `HTTP_${res.statusCode.toString()}`
                      : undefined,
                  // Done by a tool (controllers/tools.ts), not the dashboard
                  ...(req.tokenId != null && {
                    metadata: { toolGrantId: req.tokenId },
                  }),
                },
                planInfo.userRetentionDays,
              );
            })
            .catch(() => {});
        }
      }

      return result;
    };

    next();
  };
}
