import { Router, type IRouter } from "express";
import { getStreamStatus, applyStreamControl } from "../lib/signaling";
import { GetStreamStatusResponse, ControlStreamBody, ControlStreamResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/stream/status", (_req, res): void => {
  res.json(GetStreamStatusResponse.parse(getStreamStatus()));
});

router.post("/stream/control", (req, res): void => {
  const parsed = ControlStreamBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const status = applyStreamControl(parsed.data.action);
  res.json(ControlStreamResponse.parse(status));
});

export default router;
