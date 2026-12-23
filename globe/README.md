# The planet of the globe view

What `js/planet.js` draws Earth, the stars and the Milky Way with (about 2.4 MB together). Nobody
downloads this who doesn't use the globe: it is loaded, and then kept on the phone, when the globe is
first switched on. The small files (170 KB) come first and make the first picture. The sharp ones follow,
and only for the satellite look.

| File | What | Source and licence |
|---|---|---|
| `day.webp`, `relief.webp` | Earth by day; slopes (red, green) and sea (blue) | NASA Blue Marble and its height picture, as packed by [three-globe](https://github.com/vasturiano/three-globe) (MIT). NASA asks for credit. The sea comes from Solar System Scope, see below |
| `clouds.webp`, `lights.webp` | Clouds; city lights | [Solar System Scope](https://www.solarsystemscope.com/textures/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as packed by [three.js](https://github.com/mrdoob/three.js). Changed: coastline marks taken out of the clouds, thinner over land and India; of the night picture only the lamps kept |
| `stars.bin`, `milkyway.webp` | 15,544 stars to magnitude 7, six bytes each: right ascension and declination (two bytes each), brightness, colour; the Milky Way | [d3-celestial](https://github.com/ofrohn/d3-celestial) (BSD, below), from the Hipparcos catalogue. Changed: repacked, blurred |

All world pictures are plain longitude by latitude, 180° W on the left, north on top. When a file changes,
raise the number in `GLOBE` in `sw.js`: phones keep the saved copy until then.

NASA and Solar System Scope are credited on the map while they are shown (`js/app.js`).

## Licences

three-globe:

```
MIT License

Copyright (c) 2019 Vasco Asturiano

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

d3-celestial:

```
Copyright (c) 2015, Olaf Frohn
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
