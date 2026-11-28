// Called only by CompetitionService's authenticated, serialized bracket flow.
// Clients receive a room invite, never a trusted roster or a result-writing API.
export function createTournamentRoom(service, request, address) {
  const origin = new URL(address);
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    throw Error('Tournament hosting needs HTTPS.');
  const room = service.makeRoom({
    ...request.options,
    playlist: 'casual',
    maxPeople: request.players.length,
    randomArena: true,
  });
  room.allowedProfiles = new Set(request.players.map((p) => p.profileId));
  room.fixedProfiles = new Map(
    request.players.map((p) => [p.profileId, p.team])
  );
  room.cupRosterSize = request.players.length;
  room.competitionContext = {
    cupId: request.cupId,
    cupMatchId: request.cupMatchId,
    requestId: request.requestId,
  };
  const expires = Date.now() + 120000;
  room.later(() => {
    if (!room.matchId && service.rooms.get(room.code) === room) {
      room.close();
      service.rooms.delete(room.code);
    }
  }, 120000);
  return {code: room.code, address: origin.origin, expires};
}
