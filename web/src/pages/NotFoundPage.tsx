import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="page page-narrow">
      <h1 className="h1">Nothing at this address</h1>
      <p className="lede">The page may have moved, or the link is wrong.</p>
      <p>
        <Link className="btn btn-primary" to="/">
          Go to tasks
        </Link>
      </p>
    </div>
  );
}
