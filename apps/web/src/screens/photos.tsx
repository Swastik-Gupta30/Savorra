import { allCredits } from '../lib/photos';
import { Link, useTitle } from '../lib/router';

export function Photos() {
  useTitle('Photo credits');
  return (
    <main className="page">
      <h1>Photo credits</h1>
      <p className="lead">
        The photos show each kind of dish, not the exact plate a restaurant serves. They come from
        Wikimedia Commons, cropped and colour-corrected, under the licences named here.
      </p>
      <ul className="credits">
        {allCredits.map(({ dish, artist, licence, licenceUrl, page }) => (
          <li key={dish}>
            <a href={page} rel="noreferrer">
              {dish}
            </a>
            <span>{artist}</span>
            {licenceUrl ? (
              <a href={licenceUrl} rel="noreferrer">
                {licence}
              </a>
            ) : (
              <span>{licence}</span>
            )}
          </li>
        ))}
      </ul>
      <Link className="button button-plain" href="/">
        Back to Twiggy
      </Link>
    </main>
  );
}
