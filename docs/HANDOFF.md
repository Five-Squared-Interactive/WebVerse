# Handing a world to a service

How a client page (the page that shows a world and holds the visitor's own file) gives a
world the visitor made from their file to a service that will hold it, and gets the
visitor back with a link.

The client page holds no sign-in for this. The visitor signs in, and agrees to post, on
the service's own page. Any service can take a hand-over by doing what is written here;
a deployment of a client page names the services its button for handing a world over
goes to.

A visitor's files do not reach a service before the visitor has signed in there.

It is ordinary web: a form submission, a redirect, and a fragment. Nothing here is a
new protocol.

## The four steps

    client page                      service
    -----------                      -------
    1. POST the form  ------------>  keep the files, pending and private
                                     answer with its own page
    2.                               the page: what was handed over, who is
                                     signed in (or a sign-in), Post it, Go back
    3.                               Post it: the world is published under the
                                     signed-in account
    4. read the fragment  <--------  303 to the return address

### 1. The hand-over

A top-level navigation in the same tab: an HTML form, `method="post"`,
`enctype="multipart/form-data"`, submitted to the service's hand-over address. Fields,
in this order:

| Field | What it is |
| --- | --- |
| `return_to` | The client page's own address, without a fragment. Where the visitor goes afterwards. |
| `state` | 16 to 128 characters of `A-Z a-z 0-9 _ -`, made fresh by the client. The service gives it back unchanged. It is not a secret and grants nothing; it lets the client tell its own return from a link someone made up. |
| `name` | The world's name as the visitor wrote it. Optional, at most 200 characters. |
| `visibility` | `public` or `restricted` (only people the owner allows). Optional; `public` when absent. |
| `picture` | The path of one of the files in `manifest`, which is a picture the client took of the world for its card. Optional. See "The picture" below. |
| `manifest` | JSON: `{"files":[{"path":"index.veml","bytes":812}, ...]}`. Every file of the world folder, by its path inside the folder and its size. `index.veml` is among them. |
| `file` | One part per file, the bytes alone, in the manifest's order. |

Paths ride in `manifest` and not in each part's `filename`, because what a browser
sends as a filename for a path with a `/` in it is not something to build on.

The service answers a hand-over it takes with its own page, as the answer to the POST
itself. Not a redirect to that page: whether a browser sends a `SameSite=Lax` cookie on
the request that follows a redirect from another site's POST is not settled by the
cookie specification, and the page must not depend on it. Nor a redirect back to the
client page: the client's content security policy lets its form go to the service and
nowhere else, and Chromium applies that to every redirect that answers the form, so the
return would be blocked and the visitor left where they were. Everything the visitor does
next starts from the service's own page, so the cookie is sent. That first answer also
arrives without the service's own sign-in cookie, for the same reason; a service whose
page should know a signed-in visitor at once has its first answer go on to the page by
itself. A service that checks `Origin` on its own buttons must not serve its page with
the referrer policy `no-referrer`, under which a browser sends `Origin: null` even to
the page's own origin.

A hand-over the service does not take is answered with a page that says why in a
sentence and, when the return address is one it trusts, links back to it.

### 2 and 3. The service's page

The service's business, on its own origin, in its own look. It shows the name, how many
files and how large, and who is signed in. It offers a sign-in (and a way to make an
account) when nobody is, a button that posts, and a button that goes back without
posting. Nothing is published until the visitor, signed in there, presses the button
that posts.

### 4. The return

The service sends the visitor to `return_to` with the outcome in the fragment:

    <return_to>#handoff=posted&state=<state>&world=<address>&visibility=public
    <return_to>#handoff=posted&state=<state>&world=<address>&page=<address>&visibility=restricted
    <return_to>#handoff=back&state=<state>
    <return_to>#handoff=refused&state=<state>

| Key | What it is |
| --- | --- |
| `handoff` | `posted`, `back` (the visitor chose not to post) or `refused` (the service did not take the hand-over). |
| `state` | The hand-over's own, unchanged. |
| `world` | With `posted`: the address of the published world's document. |
| `page` | With `posted`, optional: the service's own page for that world, where it has one. The link to give people. |
| `visibility` | With `posted`: `public` or `restricted`. |

Only these. A service never puts a sign-in, an account's name or anything else about
the visitor in the return.

The fragment and not the query: a fragment is not sent to the server that serves the
client page, so the outcome is in no access log and in no `Referer`.

## What a service must hold to

1. **Take hand-overs only from pages it lists**, each by its exact origin. The `Origin`
   header of the POST must be one of them, and `return_to` must be on that same origin.
   It never returns anywhere else. Without this, `return_to` is an open redirect and any
   site can put a world in front of a signed-in visitor.
2. **A hand-over is pending, private and short-lived.** It belongs to the browser that
   sent it (a cookie set on the answer to the POST: host-only, `HttpOnly`,
   `SameSite=Lax`). No address shows it to anyone else, and none lists them.
3. **Receiving is not publishing.** Whoever sent the files may not be signed in. Bound
   what one sender and all senders together can leave pending, in count, bytes and
   time.
4. **The files are a stranger's.** Every path stays inside the folder; sizes are
   counted as they arrive and not taken on trust; the name is shown as text.
5. **The button that posts cannot be pressed by another site.** It is a same-origin
   form with a token the page was given, and the page is not shown in anyone's frame.
6. **The return carries public facts only**, as above.

## What the client page does

It needs no DOM beyond the one form, and no storage but the tab's own session and its
origin's cache.

- **Where.** The page's own markup or configuration names the hand-over address, never
  anything a world or a link supplies.

  > *Informative:* an example implementation names it in its markup, in a form that is
  > that implementation's own and not part of this contract:
  >
  >     <meta name="webverse-handoff" content="https://worlds.example/handoff">

  `https`, or `http` on the developer's own machine. A client names no service of its
  own in its code. The address has to agree with the two policy lines in the next
  section, so a deployment is best written from one value. A page may name several
  services; the visitor chooses among them, and the first is used until they do.
- **Leaving, with no file (version 2).** When the visitor asks to hand the world over,
  the page sends no form. It keeps the world's files in its origin's cache, because a
  same-tab navigation unloads the page and everything in it, and notes the hand-over in
  the tab's session: the `state`, the name, the service's origin, that it is waiting on
  the first step, and whether the visitor asked to keep the world to the people its
  owner allows. Nothing secret. Then it navigates the tab to the hand-over address with
  `return_to` and `state` in the query. `return_to` is worked out from the page's own
  address and never from anything a world says. A world that cannot be kept is not
  taken anywhere. For a service the visitor added, the page asks first, every time.
- **Coming back ready, and sending.** A `ready` return is acted on only when its `state`
  is the tab's own and the tab's note says it is waiting on the first step. The page
  takes the return out of its address before anything else, believed or not. It then
  takes the kept world, keeps it again, notes that the form has gone, and submits the
  form: `ticket` and `version=2` first, then the fields above with the same `return_to`
  and `state`. No press is needed. The ticket is checked only for what it is made of and goes from the address
  into the form: it is not noted, kept, shown or logged. If the kept world is gone the
  page says so and sends nothing. A second `ready` after the form has gone sends
  nothing, and a hand-over that failed starts again from the first step on the next
  press.
- **Coming back.** The page reads the fragment. It is taken only when the tab noted a
  hand-over with that `state`, and a `world` address is taken only when it is one the
  page would open if the visitor typed it. Anything else is ignored.
  - `posted`, public: the kept files are dropped and the page opens the published
    world by its address, like any world, with the link on show.
  - `posted`, restricted: a world only some people may see is not opened by the page,
    since it would have to be read without the visitor's sign-in at the service. The
    page says it was posted and gives the link to its own page, to open in a new tab.
  - `back` or `refused`: the page takes the kept files and shows the world again, as it
    was.
  - No fragment, but a hand-over noted (the visitor pressed the browser's Back on the
    service's page): the same as `back`.

## What a deployment of a client page must do

- Give the page three things that agree:
  - the service's hand-over address, as above;
  - `form-action <the service's origin>` in the page's content security policy. A form
    submission to an origin the policy does not let in is blocked by the browser. A page
    that lets visitors add a service of their own (next section) may allow `https:` in
    its markup and narrow it itself as it starts, to the services it names and the ones
    this visitor added;
  - a referrer policy other than `no-referrer`, such as `strict-origin`. Under
    `no-referrer` a browser sends `Origin: null` on a form submission to another site,
    and the service cannot tell which page it came from. With `strict-origin` the
    page's address is not sent, only its origin.

  A deployment is best written from one value, so the three cannot disagree.

  > *Informative:* an example implementation writes all three from one build setting of
  > its own, and checks that they agree:
  > `WEBVERSE_HANDOFF=<the service's hand-over address>` (an example implementation's setting).
- Have the service list the client page's origin.

A page that names no service lets no form leave it and does not offer a hand-over. A
page whose three lines disagree should not offer one either.

## A service a visitor adds

A visitor can add a service the page was not built with, by pasting its hand-over
address into the page's menu: the address the form is sent to (step 1 above), whole,
as the service gives it on its own pages. It is `https` (`http` on this machine only,
in a build made to be tried here), names one plain site, and has no name, password or
fragment in it. The client asks the site for nothing: there is no file to serve and no
discovery. A site's bare name is not an address, and the client guesses nothing for it.

Such a service is shown by its site and by nothing it says of itself. The client
promises nothing for it (no description, no tick for keeping a place to a few people),
and asks the visitor every time before a place is sent to it. Nothing else about the
service changes: it still takes worlds only from pages whose origin it lists.

## Limits

A service states its own. A hand-over larger than the service takes is refused on its
page, after the upload; the client cannot know the limit before it asks.

## What a service needs to know beyond the steps

This section is the service side's. Where it and an earlier part of this file differ,
this is the later text.

**How a page learns a service's hand-over address.** In one of two ways: from its own
build configuration, or from a visitor pasting the address the service gave them. A
service tells people its address in its own words, on its own pages. Discovery by a
well-known file is deliberately not part of this contract yet: a page asks a site
nothing before the visitor sends a place to it. Knowing the address is not being
allowed to use it. A service still takes hand-overs only from the pages it lists, and
a visitor who adds a service on a page it does not list is told so on the service's own
page, with nothing posted.

**Version.** The form carries `version`. The current version is `2` (the last section
of this file); a form with no `version` is version 1, which sent files before sign-in
and which the reference service no longer takes. A service refuses a version it does
not know, and ignores a field it does not know. A client ignores a key in the return
that it does not know. There is no version in the return yet.

**The picture.** A world made from a file has no picture of its own, so a client may
take one as the visitor asks for a link: the view they have, as a JPEG of at most 2 MB.
It sends it as one more file of the world, `thumbnail.jpg`, names that file in the
world's document as its `preview`, and says which file it is in `picture`. A client
does this only for a world that names no preview and has no file of that name, and
never for a world it sends as `restricted`. A service that knows the field keeps the
file only when the world is posted for anyone and the file is a picture it would take
from the world's owner (the reference service: PNG, JPEG or WebP by its bytes, at most
2 MB, under the name `thumbnail.` and its kind); otherwise it leaves that one file out
and posts the world without it. It never refuses a world over its picture. A service
that does not know the field ignores it, as any field it does not know, and keeps the
file as one of the world's own. A form with no `picture` is taken as before.

**The world must be readable from another site.** A client opens the returned `world`
from another origin (often a frame of its own), so every file of the world has to be served with
`Access-Control-Allow-Origin` (any origin, or the client's), without needing a cookie.
A service that returns a world it serves without that header returns a link that does
not open. A world only some people may see is the exception: the client does not open
it at all, and sends the visitor to `page`.

**What `page` is.** An address on the service's own origin that a person opens in a
browser tab and sees the world, with no client installed and without having been to the
client's page first. For a world only some people may see, it is where they are asked
to sign in. It is the address to copy and send. A service with no such page leaves
`page` out, and the client makes a link of its own to `world`. `world` is the document's
address, for a program; opened in a tab it is a file of text.

**`visibility`.** A service that cannot keep a world to the people its owner allows
refuses a hand-over that asks for `restricted`; it does not post it as `public`. The
value in the return is what was done, which a visitor may have changed on the service's
page.

**`name`.** The name the visitor gave, for the service to show and list the world
under. The world's document has a title of its own, which the client may have set to
the same name before sending. The reference service lists under `name` (as the visitor
leaves it on its page) and does not rewrite the document.

**Limits.** A service states its own and refuses over them. The client cannot know
them before it sends. The reference service: by account, set by its operator (500 MB
and 4096 files a hand-over unless they say otherwise), one hour waiting, two minutes
for the browser to ask for the page after sending, five minutes for a ticket.

**Errors.** A hand-over a service does not take is answered on the service's own page,
in a sentence for the visitor. The client is told only `handoff=refused`, and only when
the service trusts the return address. It is told nothing when the page that sent the
form is not one the service lists: the visitor is left on the service's page, with no
way back but the browser's own.

**Cookies, for a service that ties a hand-over to the browser with one.**

- Give it the `__Host-` name (`Secure`, `Path=/`, no `Domain`). A cookie with a plain
  name can be set again for the whole domain by any other name under it, or by an
  answer in clear; the browser then sends both, and the copy that was planted comes
  last. With the `__Host-` name no such copy can be made.
- Refuse any request that carries two cookies of a name the service relies on, the
  sign-in's included. Do not pick one.
- `SameSite=Lax`, not `Strict`: the visitor comes back from signing in by a navigation
  from another site. The one exception is the cookie beside a ticket (the last
  section), which has to come with a form from the client's site and so is `None`.
- Do not serve the hand-over in clear, except on the developer's own machine under a
  cookie name a public host never reads.

**The `Origin` check keeps other web pages out and nothing else.** A program writes any
`Origin` it likes. What keeps a program from filling a service is the ticket (the last
section): it has to be signed in to an account to send anything. Even so, give a
hand-over its seat only when all of it has arrived, and drop one whose page the sending
browser never asks for.

## Version 2: the visitor signs in before any file is sent

A visitor's files do not reach a service before the visitor has signed in there. This
section replaces step 1 of "The four steps" and is
the whole of what a client and a service do differently. Steps 2 to 4, the return, and
everything in the section above still hold. The form's `version` is now `2`; a service
that requires sign-in first refuses a form without it.

    client page                         service
    -----------                         -------
    1. go to the service (no files) --> is return_to on a page it lists? is the
                                        visitor signed in (or: sign them in)?
    2. read the fragment  <-----------  303 to return_to#handoff=ready&state&ticket
    3. POST the form + ticket  -------> the ticket is live, this browser's, this
                                        page's: keep the files, answer with its page
    4. (as before: the service's page, Post it or Go back, the return)

### 1. Asking: a plain navigation, no files

The client page notes the hand-over in the tab and keeps the world's files, exactly as
it did before leaving in version 1, then navigates the tab (`location.assign`, no form)
to the service's hand-over address with two query parameters:

    GET <hand-over address>?return_to=<the page's own address, no fragment>&state=<state>

`return_to` and `state` are as in version 1. Nothing else is sent. No file leaves the
page in this step.

The service, in this order:

1. Checks that `return_to` is on the origin of a page it lists. This is the whole check
   of who is asking: a navigation carries no `Origin` header worth trusting. A page it
   does not list gets the service's refusal page and no way back.
2. Finds who is signed in, by its own sign-in cookie. Nobody: it shows its own page,
   which says which site wants to send a place and offers sign-in (and a way back to
   `return_to#handoff=back&state=<state>`). Sign-in returns to this same address.
3. Signed in: it makes a ticket and answers `303` to
   `return_to#handoff=ready&state=<state>&ticket=<ticket>`, at once, with no button to
   press.

### 2 and 3. Coming back ready, and sending

The client reads the fragment as it reads any return (`state` must be the tab's own),
finds `handoff=ready`, removes the fragment from the address, takes the kept world out
of its cache, and submits the version 1 form to the same hand-over address with two
more fields, first:

| Field | What it is |
| --- | --- |
| `ticket` | The `ticket` from the fragment, unchanged. |
| `version` | `2`. |

then `return_to` and `state` (the same two values it sent in step 1), `name`,
`visibility`, `manifest` and the files, as before. It keeps the world in its cache
again before submitting, because the tab leaves again.

What the client must hold while the visitor is away, both times: the tab's note (the
`state`, the name, and now which step it is waiting on) and the world's files. A
`ready` return with a `state` the tab did not note is ignored and its fragment removed:
any site can send a signed-in visitor through step 1, and the ticket that comes back
is then simply never used.

On `ready` the client does not show the ticket, store it, log it or put it anywhere but
the form. If the kept world is gone (the browser cleared it), it says so and sends
nothing.

### The ticket

Opaque to the client: up to 200 characters of `A-Z a-z 0-9 _ - .`.

What it is good for: **one** hand-over, sent within **five minutes**, to the service
that made it, from **the browser** the service made it for, by a form whose `Origin` and
`return_to` are the page it was made for, landing as a pending hand-over under **the
account** that was signed in when it was made.

What it is not: it is not a sign-in. It reads nothing, publishes nothing, and names
nobody. A place sent with it is still only waiting, shown only to the browser that sent
it, until the same account presses the service's own button.

How the reference service ties it to the browser: beside the ticket in the fragment it
sets a cookie (`__Host-` name, `Secure`, `HttpOnly`, `SameSite=None` so that it comes
with the form from the client's site) holding a second secret, and takes a ticket only
with its own cookie. A ticket copied out of an address or a history is useless
elsewhere. Considered and not used: tying it to the sender's network address (it
changes, and is shared); to the sign-in cookie (`SameSite=Lax`, so it is not sent with
a form from another site); to nothing (a copied ticket could then fill the account's
waiting places, though still publish nothing). On one machine the cookie needs the same
attributes: a client at `localhost` and a service at `127.0.0.1` are different sites,
whatever their ports, so a `Lax` cookie does not come with the form there either.

A ticket is spent when the service accepts the form's text fields, before the files.
A hand-over that then fails (a file too large, a broken connection) needs a new ticket:
the client starts again from step 1, which for a signed-in visitor is one silent round
trip.

### Why step 1 answers a signed-in visitor without asking

Considered: a "Send this place here? Continue" page on every hand-over. Not used,
because the answer the visitor gives is already asked later, with more in front of
them. What the silent answer hands out is a ticket, to the listed page's own address
and to nowhere else. Its bounds are above; whatever is sent with it waits, unpublished,
until the visitor presses Post it on the service's page, which names the site that
sent it. A site that is not listed gets nothing. Any site can walk a signed-in visitor
through step 1, and all that happens is that they arrive at the listed page with a
ticket the page ignores. A service keeps few tickets live per account, so this cannot
be used to pile them up.

### What a service counts by, now

Step 1 is open to anyone, so it is limited by the asker's network address. Everything
from the ticket on belongs to an account, and is limited by account: how large a place,
how many files, how many waiting, how many in a while. A service can therefore give
one account more room than another.
