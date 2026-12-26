// No public route, fleet data, subscription keys or push privileges here.
export default {
  async scheduled(_event, env) {
    if (!env.FLEET_CLOCK_KEY) throw new Error("Clock key missing");
    const response = await fetch(
      "https://aiship.codeface.co/api/alerts/push/tick",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + env.FLEET_CLOCK_KEY },
        redirect: "manual",
      }
    );
    if (response.status !== 204) throw new Error("Fleet clock HTTP " + response.status);
  },
};
