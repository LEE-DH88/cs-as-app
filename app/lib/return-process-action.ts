export function getProcessActionDisplayName(value?: string) {
  if (!value) return "미선택";
  if (value === "자체 B급활용") return "원자재화";
  if (value === "안성물류폐기이동") return "안성폐기";
  return value;
}
