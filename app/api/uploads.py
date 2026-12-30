from fastapi import HTTPException, Request, Response
from fastapi.routing import APIRoute


class LimitedUploadRoute(APIRoute):
    max_body_bytes: int
    excess_detail = "File is too large"

    def get_route_handler(self):
        handle = super().get_route_handler()

        async def limited(request: Request) -> Response:
            size = request.headers.get("content-length")
            if size is not None and (not size.isdecimal() or len(size) > 10):
                raise HTTPException(400, "Invalid Content-Length")
            if size is not None and int(size) > self.max_body_bytes:
                raise HTTPException(413, self.excess_detail)

            received = 0

            async def receive():
                nonlocal received
                message = await request.receive()
                received += len(message.get("body", b""))
                if received > self.max_body_bytes:
                    raise HTTPException(413, self.excess_detail)
                return message

            return await handle(Request(request.scope, receive))

        return limited
