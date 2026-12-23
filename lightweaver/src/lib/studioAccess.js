// Studio Admin extends a native worker's project and artwork tools. Decisions
// about accounts, access grants, plate ownership and credentials stay with Owners.
export function canManageStudio(member) {
  return member?.role === 'owner'
    || (member?.role === 'worker' && member.studioAdmin === true && Boolean(member.username));
}

const labels = { owner: 'Owner', admin: 'Studio Admin', worker: 'Worker', customer: 'Art Owner' };

export function accountRole(account) {
  return account.role === 'worker' && canManageStudio(account) ? 'admin' : account.role;
}

export function studioRoleLabel(account) {
  return labels[accountRole(account)] || '';
}
