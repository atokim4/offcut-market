"use client";
import { Sorry } from "../../lib/client.tsx";
export default function Broken({ reset }: { reset: () => void }) { return <Sorry kind="broken" again={reset} />; }
