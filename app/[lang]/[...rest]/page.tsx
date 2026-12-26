import { notFound } from "next/navigation";
/** Any address that is no page gets the shop's own "not found", in the right language. */
export default function Nowhere() { notFound(); }
