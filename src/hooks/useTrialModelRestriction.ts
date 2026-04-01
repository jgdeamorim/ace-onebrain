// Trial model restriction removed — Pro is always active.
export function useTrialModelRestriction() {
  return {
    isTrial: false,
    isLoadingTrialStatus: false,
  };
}
