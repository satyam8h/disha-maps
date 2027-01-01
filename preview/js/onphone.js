// Where the search, "Explore nearby", the place card and the router find what is saved on this phone: a
// PhonePlaces (js/phoneplaces.js), a PhoneRoutes (js/phoneroutes.js), and a search among India's towns for
// trips over its main roads: null while those are not saved. Put here when the app starts. A
// module of its own, because each needs the others.
export const onPhone = { places: null, routes: null, towns: () => null };
