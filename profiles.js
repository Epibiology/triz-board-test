/*
 * TRIZ BCI 2.1 — profiles module
 * Profiles, team members and invitations.
 */

export function createProfilesApi({ notifyWorker, currentUid }) {
  if (typeof notifyWorker !== "function") {
    throw new TypeError("notifyWorker must be a function");
  }

  async function request(type, payload = {}) {
    const result = await notifyWorker(type, payload);

    if (!result || result.ok !== true) {
      const error = new Error(
        result?.error || result?.message || `Request failed: ${type}`
      );
      error.code = result?.code || "worker-request-failed";
      error.httpStatus = result?.httpStatus;
      throw error;
    }

    return result;
  }

  function validateNickname(value) {
    const nickname = String(value ?? "")
      .trim()
      .replace(/^@/, "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(nickname)) {
      throw new Error(
        "Ник: 3–24 символа, латинские буквы, цифры или _."
      );
    }

    return nickname;
  }

  async function getProfile() {
    const p = await request("profileget");

    return {
      uid: String(p.uid || currentUid || ""),
      nickname: String(p.nickname || ""),
      displayName: String(p.displayName || ""),
      role: p.role === "owner" ? "owner" : "member",
      active: p.active === true,
      memberLimit: Number(p.memberLimit || 12)
    };
  }

  async function setNickname(value) {
    const nickname = validateNickname(value);
    const result = await request("profileset", { nickname });

    return {
      nickname: String(result.nickname || nickname),
      role: result.role === "owner" ? "owner" : "member"
    };
  }

  async function listMembers() {
    const result = await request("memberslist");
    const members = Array.isArray(result.members)
      ? result.members
      : [];

    return {
      members: members.map(member => ({
        uid: String(member.uid || ""),
        nickname: String(member.nickname || ""),
        displayName: String(
          member.displayName || member.nickname || "Участник"
        ),
        role: member.role === "owner" ? "owner" : "member"
      })),
      activeCount: Number(result.activeCount ?? members.length),
      memberLimit: Number(result.memberLimit || 12)
    };
  }

  async function createEmailInvitation(emailValue) {
    const email = String(emailValue ?? "").trim().toLowerCase();

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new Error("Укажите корректную электронную почту.");
    }

    const result = await request("invitecreate", { email });

    if (!result.invite) {
      throw new Error("Worker не вернул код приглашения.");
    }

    return {
      invite: String(result.invite),
      email
    };
  }

  return Object.freeze({
    getProfile,
    setNickname,
    listMembers,
    createEmailInvitation,
    validateNickname
  });
}
