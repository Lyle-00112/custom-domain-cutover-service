export type CutoverState = "hold" | "switch";

export function chooseCutover(verificationFinished: boolean, dnsRecordsWritten: boolean): CutoverState {
  return verificationFinished && dnsRecordsWritten ? "switch" : "hold";
}
